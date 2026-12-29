"""Frame the workspace agent and independent execs on one authenticated SSH stdio."""

import contextlib
import os
import selectors
import signal
import struct
import subprocess
import sys


HEADER = struct.Struct("!IBI")
STATUS = struct.Struct("!i")
OPEN, DATA, END, CANCEL, STDERR, EXIT, PREVIEW = range(1, 8)
MAX_FRAME = 1024 * 1024
MAX_EXECS = 16
CHUNK = 65536


# A raw TCP bridge for a user-selected server loopback port. Run separately
# from the selector so slow services cannot stall the editor or the terminal.
PREVIEW_SOURCE = r"""
import os, socket, sys, threading
port, family = int(sys.argv[1]), int(sys.argv[2])
try:
    conn = socket.create_connection(("::1" if family == 6 else "127.0.0.1", port), 5)
except OSError:
    if family:
        raise
    conn = socket.create_connection(("::1", port), 5)
conn.settimeout(180)
def send():
    try:
        while True:
            block = os.read(0, 65536)
            if not block:
                conn.shutdown(socket.SHUT_WR)
                return
            conn.sendall(block)
    except OSError:
        conn.close()
threading.Thread(target=send, daemon=True).start()
while True:
    block = conn.recv(65536)
    if not block:
        break
    view = memoryview(block)
    while view:
        view = view[os.write(1, view):]
"""


class ProtocolError(Exception):
    pass


class Channel:
    def __init__(self, mux, number, payload, preview=False):
        self.mux = mux
        self.number = number
        self.pending = bytearray()
        self.ended = False
        if preview:
            family = payload[2] if len(payload) == 3 else 0
            port = int.from_bytes(payload[:2], "big")
            if not number or len(payload) not in (2, 3) or not port or family not in (0, 4, 6):
                raise ValueError("invalid preview port")
            args = [sys.executable, "-I", "-B", "-u", "-c", PREVIEW_SOURCE, str(port), str(family)]
        else:
            source = payload.decode("utf-8")
            args = [sys.executable, "-I", "-B", "-u", "-c", source] if number == 0 else ["/bin/sh", "-c", source]
        self.proc = subprocess.Popen(
            args, cwd=os.path.expanduser("~"), start_new_session=True,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0,
        )
        for pipe in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            os.set_blocking(pipe.fileno(), False)
        self.outputs = {self.proc.stdout: DATA, self.proc.stderr: STDERR}
        if not mux.paused:
            self.watch_output(True)

    def watch_output(self, enabled):
        for pipe in self.outputs:
            if enabled:
                self.mux.selector.register(pipe, selectors.EVENT_READ, self.read_output)
            else:
                self.mux.selector.unregister(pipe)

    def read_output(self, pipe):
        chunk = os.read(pipe.fileno(), CHUNK)
        if chunk:
            self.mux.send(self.number, self.outputs[pipe], chunk)
        else:
            self.mux.selector.unregister(pipe)
            del self.outputs[pipe]
            pipe.close()

    def feed(self, data):
        pipe = self.proc.stdin
        if self.ended or not data:
            return
        # A stopped reader must not block control frames for other channels.
        # Allow a complete 8 MiB agent request plus one frame in flight.
        if len(self.pending) + len(data) > 9 * MAX_FRAME:
            self.mux.send(self.number, STDERR, b"stdin backlog exceeded\n")
            self.cancel()
            return
        if not self.pending:
            self.mux.selector.register(pipe, selectors.EVENT_WRITE, self.write_input)
        self.pending.extend(data)

    def write_input(self, pipe):
        if pipe.closed:
            return  # an earlier event in this batch cancelled the channel
        try:
            written = os.write(pipe.fileno(), self.pending[:CHUNK])
        except BrokenPipeError:
            self.close_input()
            return
        del self.pending[:written]
        if not self.pending:
            self.mux.selector.unregister(pipe)
            if self.ended:
                pipe.close()

    def close_input(self):
        self.ended = True
        if self.pending:
            self.mux.selector.unregister(self.proc.stdin)
            self.pending.clear()
        self.proc.stdin.close()

    def finish_input(self):
        self.ended = True
        if not self.pending:
            self.close_input()

    def cancel(self):
        self.close_input()
        with contextlib.suppress(ProcessLookupError):
            os.killpg(self.proc.pid, signal.SIGKILL)


class Mux:
    def __init__(self):
        self.selector = selectors.DefaultSelector()
        self.channels = {}
        self.input = bytearray()
        self.output = bytearray()
        self.paused = False

    def send(self, number, opcode, data):
        if not self.output:
            self.selector.register(sys.stdout.buffer, selectors.EVENT_WRITE, self.flush)
        self.output.extend(HEADER.pack(number, opcode, len(data)))
        self.output.extend(data)

    def flush(self, stream):
        written = os.write(stream.fileno(), self.output[:CHUNK])
        del self.output[:written]
        if not self.output:
            self.selector.unregister(stream)

    def dispatch(self, number, opcode, data):
        channel = self.channels.get(number)
        if opcode in (OPEN, PREVIEW):
            if channel is not None:
                raise ProtocolError("duplicate channel")
            try:
                if number and sum(n != 0 and (n >> 31) == (number >> 31) for n in self.channels) >= MAX_EXECS:
                    raise ValueError("too many exec channels")
                self.channels[number] = Channel(self, number, data, opcode == PREVIEW)
            except (ValueError, OSError) as exc:
                self.send(number, STDERR, (str(exc) + "\n").encode("utf-8", "replace"))
                self.send(number, EXIT, STATUS.pack(126))
            return
        if opcode not in (DATA, END, CANCEL) or (opcode != DATA and data):
            raise ProtocolError("invalid operation")
        if channel is None:
            return  # a close, cancellation or write racing a completed child
        if opcode == DATA:
            channel.feed(data)
        elif opcode == END:
            channel.finish_input()
        else:
            channel.cancel()

    def receive(self, stream):
        # The bootstrap used this same BufferedReader to read our source. It
        # may already own the beginning of the first frame, even before poll.
        chunk = stream.read(CHUNK)
        if chunk is None:
            return False
        if not chunk:
            if self.input:
                raise ProtocolError("incomplete frame")
            raise EOFError
        self.input.extend(chunk)
        while len(self.input) >= HEADER.size:
            number, opcode, size = HEADER.unpack_from(self.input)
            if size > MAX_FRAME:
                raise ProtocolError("frame too large")
            end = HEADER.size + size
            if len(self.input) < end:
                break
            self.dispatch(number, opcode, self.input[HEADER.size:end])
            del self.input[:end]
        return True

    def run(self):
        for stream in (sys.stdin.buffer, sys.stdout.buffer):
            os.set_blocking(stream.fileno(), False)
        self.selector.register(sys.stdin.buffer, selectors.EVENT_READ)
        input_ready = True
        while True:
            # Apply backpressure to child streams, never to a cancellation.
            paused = len(self.output) > MAX_FRAME
            if self.paused != paused:
                self.paused = paused
                for channel in self.channels.values():
                    channel.watch_output(not self.paused)
            if len(self.output) > 8 * MAX_FRAME:
                raise ProtocolError("control reply backlog exceeded")
            # A process can close both output pipes before it exits. Only
            # those channels need a timer to check for a final return code.
            timeout = .05 if any(not c.outputs for c in self.channels.values()) else None
            for key, _ in self.selector.select(0 if input_ready else timeout):
                if key.fileobj is sys.stdin.buffer:
                    input_ready = True
                else:
                    with contextlib.suppress(BlockingIOError):
                        key.data(key.fileobj)
            if input_ready:
                input_ready = self.receive(sys.stdin.buffer)
            for number, channel in list(self.channels.items()):
                if channel.outputs:
                    continue
                code = channel.proc.poll()
                if code is not None:
                    channel.close_input()
                    self.send(number, EXIT, STATUS.pack(code))
                    del self.channels[number]

    def close(self):
        for channel in self.channels.values():
            if channel.number:
                channel.cancel()
            else:
                # Let agent.py observe EOF and clean up its PTYs first.
                channel.close_input()
        for channel in self.channels.values():
            try:
                channel.proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                channel.cancel()
                channel.proc.wait()
            for pipe in channel.outputs:
                pipe.close()
        self.selector.close()


def stop(*_):
    raise EOFError


if __name__ == "__main__":
    mux = Mux()
    try:
        signal.signal(signal.SIGHUP, stop)
        signal.signal(signal.SIGTERM, stop)
        mux.run()
    except (EOFError, BrokenPipeError):
        pass
    except ProtocolError as error:
        sys.exit(str(error))
    finally:
        mux.close()
