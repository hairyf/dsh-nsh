"""Exercise the framed SSH process locally with unnamed pipes, without a host."""

import json
import os
from pathlib import Path
import select
import socket
import signal
import struct
import subprocess
import sys
import tempfile
import time
import unittest


MUX = Path(__file__).with_name("mux.py").read_bytes()
AGENT = Path(__file__).with_name("agent.py").read_bytes()
HEADER = struct.Struct("!IBI")
OPEN, DATA, END, CANCEL, STDERR, EXIT = range(1, 7)


def frame(number, op, data=b""):
    return HEADER.pack(number, op, len(data)) + data


@unittest.skipUnless(os.name == "posix", "requires a POSIX host")
class MuxTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        other = self.home / "not home"
        other.mkdir()
        loader = 'import sys;exec(compile(sys.stdin.buffer.read(%d),"<dsh-ssh>","exec"))' % len(MUX)
        self.proc = subprocess.Popen(
            [sys.executable, "-I", "-u", "-c", loader], cwd=other,
            env=dict(HOME=str(self.home), PATH=os.defpath, LANG="C.UTF-8", SHELL="/bin/sh"),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        self.addCleanup(self.cleanup_mux)
        self.output = {}
        self.errors = {}
        self.codes = {}
        self.first = True
        self.expected_error = None

    def cleanup_mux(self):
        try:
            if not self.proc.stdin.closed:
                self.proc.stdin.close()
            try:
                self.proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
                self.fail("mux did not clean up after EOF")
            if self.expected_error:
                self.assertNotEqual(self.proc.returncode, 0)
                self.assertIn(self.expected_error, self.proc.stderr.read())
            elif self.proc.returncode:
                self.fail(self.proc.stderr.read())
        finally:
            self.proc.stdout.close()
            self.proc.stderr.close()

    def send(self, data):
        # The framing starts immediately after source, with no extra newline.
        self.proc.stdin.write((MUX if self.first else b"") + data)
        self.proc.stdin.flush()
        self.first = False

    def read(self, count, deadline):
        buf = bytearray()
        while len(buf) < count:
            wait = max(0, deadline - time.monotonic())
            self.assertTrue(select.select([self.proc.stdout], [], [], wait)[0], "frame timed out")
            chunk = os.read(self.proc.stdout.fileno(), count - len(buf))
            self.assertTrue(chunk, "unexpected EOF")
            buf.extend(chunk)
        return bytes(buf)

    def until(self, ready):
        deadline = time.monotonic() + 6
        while not ready():
            number, opcode, size = HEADER.unpack(self.read(HEADER.size, deadline))
            self.assertNotIn(number, self.codes, "data followed an exit frame")
            self.assertLessEqual(size, 1024 * 1024)
            payload = self.read(size, deadline)
            if opcode == EXIT:
                self.codes[number], = struct.unpack("!i", payload)
            else:
                self.assertIn(opcode, (DATA, STDERR))
                streams = self.output if opcode == DATA else self.errors
                streams.setdefault(number, bytearray()).extend(payload)

    def test_preview_is_an_independent_loopback_byte_stream(self):
        preview = 1 << 31
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen(1)
            listener.settimeout(6)
            port = listener.getsockname()[1]
            self.send(frame(preview, 7, struct.pack("!H", port)) +
                      frame(preview, DATA, b"GET /game HTTP/1.1\r\n\r\n") +
                      frame(1, OPEN, b"printf live"))
            conn, addr = listener.accept()
            with conn:
                conn.settimeout(6)
                self.assertEqual(addr[0], "127.0.0.1")
                self.until(lambda: 1 in self.codes)
                self.assertEqual(self.output[1], b"live")
                request = b""
                while len(request) < 22:
                    block = conn.recv(128)
                    self.assertTrue(block)
                    request += block
                self.assertEqual(request, b"GET /game HTTP/1.1\r\n\r\n")
                body = b"HTTP/1.1 200 OK\r\n\r\n" + bytes(range(256)) * 512
                conn.sendall(body)
            self.until(lambda: preview in self.codes)
            self.assertEqual(self.output[preview], body)
            self.assertEqual(self.codes[preview], 0)
        self.send(frame(preview + 1, 7, b"\x00\x00"))
        self.until(lambda: preview + 1 in self.codes)
        self.assertEqual(self.codes[preview + 1], 126)

    def test_agent_and_commands_share_connection(self):
        self.send(frame(0, OPEN, AGENT) + frame(0, DATA, b'{"op":"open","path":"~"}\n')
                  + frame(1, OPEN, b'pwd; printf error >&2; exit 17') + frame(2, OPEN, b'cat'))
        self.until(lambda: 1 in self.codes and b"\n" in self.output.get(0, b""))
        self.assertEqual(json.loads(self.output[0])["result"]["root"], str(self.home))
        self.assertEqual(self.output[1], os.fsencode(self.home) + b"\n")
        self.assertEqual(self.errors[1], b"error")
        self.assertEqual(self.codes[1], 17)
        self.send(frame(0, DATA, b'{"op":"close"}\n') + frame(2, DATA, b"after agent")
                  + frame(2, END) + frame(3, OPEN, "printf '\u6587\u4ef6'".encode()))
        self.until(lambda: len(self.codes) == 4)
        self.assertEqual(self.codes, {0: 0, 1: 17, 2: 0, 3: 0})
        self.assertEqual(self.output[2], b"after agent")
        self.assertEqual(self.output[3], "\u6587\u4ef6".encode())

    @unittest.skipUnless(socket.has_ipv6, "needs IPv6")
    def test_preview_on_ipv6_loopback(self):
        with socket.socket(socket.AF_INET6) as listener:
            try:
                listener.bind(("::1", 0))
            except OSError:
                self.skipTest("IPv6 loopback not configured")
            listener.listen(2)
            listener.settimeout(5)
            for i, family in enumerate([6, 0]):
                number = (1 << 31) + i
                self.send(frame(number, 7, struct.pack("!HB", listener.getsockname()[1], family)))
                conn, _ = listener.accept()
                with conn:
                    conn.sendall(b"IPv6")
                self.until(lambda: number in self.codes)
                self.assertEqual(self.output[number], b"IPv6")

    def test_fragmented_header_binary_and_backpressure(self):
        first = frame(42, OPEN, b"cat")
        self.send(first[:3])
        self.send(first[3:] + frame(43, OPEN, b"cat >&2"))
        binary = bytes(range(256)) * 4096
        self.send(frame(42, DATA, binary) + frame(43, DATA, binary[::-1])
                  + frame(43, END) + frame(42, END))
        self.until(lambda: len(self.codes) == 2)
        self.assertEqual(self.codes, {42: 0, 43: 0})
        self.assertEqual(self.output, {42: binary})
        self.assertEqual(self.errors, {43: binary[::-1]})

    def test_blocked_input_can_be_cancelled(self):
        self.send(frame(1, OPEN, b"exec sleep 60") + frame(1, DATA, b"x" * 1048576)
                  + frame(2, OPEN, b"printf ready"))
        self.until(lambda: 2 in self.codes)
        self.assertEqual(self.output[2], b"ready")
        self.send(frame(1, CANCEL))
        self.until(lambda: 1 in self.codes)
        self.assertEqual(self.codes[1], -signal.SIGKILL)

    def test_early_pipe_closure_and_late_control_frames(self):
        self.send(frame(7, OPEN, b"exec 1>&- 2>&-; sleep .1; exit 19"))
        self.until(lambda: 7 in self.codes)
        self.assertEqual(self.codes[7], 19)
        self.send(frame(7, CANCEL) + frame(7, END) + frame(8, OPEN, b"exit 0"))
        self.until(lambda: 8 in self.codes)
        self.assertEqual(self.codes[8], 0)

    def test_oversized_header_is_rejected_before_reading_body(self):
        self.expected_error = b"frame too large"
        self.send(HEADER.pack(8, OPEN, 1048577))
        self.proc.wait(timeout=3)

    def test_eof_reaps_running_children(self):
        self.send(frame(0, OPEN, b"import os,time;print(os.getpid());time.sleep(60)")
                  + frame(1, OPEN, b"echo $$; exec sleep 60"))
        self.until(lambda: all(b"\n" in self.output.get(n, b"") for n in (0, 1)))
        self.proc.stdin.close()
        self.assertEqual(self.proc.wait(timeout=4), 0)
        for pid in self.output.values():
            with self.assertRaises(ProcessLookupError):
                os.kill(int(pid), 0)

    def test_exec_limit_reserves_agent_and_invalid_utf8_is_local(self):
        self.send(frame(99, OPEN, b"\xff"))
        self.until(lambda: 99 in self.codes)
        self.assertEqual(self.codes[99], 126)
        self.assertTrue(self.errors[99])
        self.send(b"".join(frame(n, OPEN, b"exec sleep 60") for n in range(1, 18))
                  + frame(0, OPEN, b"print('agent')"))
        self.until(lambda: 17 in self.codes and 0 in self.codes)
        self.assertEqual(self.codes[17], 126)
        self.assertEqual(self.codes[0], 0)
        self.assertEqual(self.output[0], b"agent\n")


if __name__ == "__main__":
    unittest.main()
