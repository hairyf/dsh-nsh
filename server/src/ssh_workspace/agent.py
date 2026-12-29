"""One SSH workspace per process. JSON lines on stdio, terminal bytes on PTYs."""

import codecs
import collections
import contextlib
import ctypes
import errno
import fcntl
import hashlib
import json
import os
import pty
import pwd
import secrets
import select
import signal
import socket
import stat
import struct
import subprocess
import sys
import termios
import time


MAX_FILE = 1024 * 1024
MAX_LINE = 8 * MAX_FILE
MAX_ENTRIES = 1000
DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class Error(Exception):
    pass


def string(value):
    if not isinstance(value, str):
        raise Error("request: expected a string")
    value.encode("utf-8")  # reject lone surrogates, including surrogateescaped paths
    return value


def parts(path, allow_root=False):
    if allow_root and path in ("", "."):
        return []
    if len(string(path).encode()) > 4096 or "\x00" in path:
        raise Error("invalid-path: invalid workspace path")
    split = path.split("/")
    if any(x in ("", ".", "..") for x in split):
        raise Error("invalid-path: expected a relative workspace path")
    return split


@contextlib.contextmanager
def directory(root, names):
    # Traverse component by component. A string prefix or realpath check alone
    # would leave a race if a directory were swapped for a symbolic link.
    fd = os.open(".", DIRECTORY, dir_fd=root)
    try:
        for name in names:
            child = os.open(name, DIRECTORY, dir_fd=fd)
            os.close(fd)
            fd = child
        yield fd
    finally:
        os.close(fd)


def metadata(parent, name):
    info = os.stat(name, dir_fd=parent, follow_symlinks=False)
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
        raise Error("invalid-path: symbolic links and special files are not supported")
    return info


def read_file(parent, name):
    if not stat.S_ISREG(metadata(parent, name).st_mode):
        raise Error("invalid-path: expected a regular file")
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY, dir_fd=parent)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise Error("invalid-path: expected a regular file")
        data = stream.read(MAX_FILE + 1)
    if len(data) > MAX_FILE:
        raise Error("too-large: file exceeds 1 MiB")
    if b"\0" in data:
        raise Error("binary: cannot open binary data as text")
    try:
        return data.decode("utf-8"), info
    except UnicodeDecodeError:
        raise Error("binary: expected UTF-8 text")


def version(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def check_version(parent, name, expected):
    try:
        text, info = read_file(parent, name)
    except FileNotFoundError:
        raise Error("conflict: file no longer exists")
    if expected != version(text):
        raise Error("conflict: file changed, reload before continuing")
    return info


def verify_unchanged(parent, name, current):
    try:
        latest = metadata(parent, name)
    except FileNotFoundError:
        raise Error("conflict: file no longer exists")
    if (current.st_dev, current.st_ino, current.st_ctime_ns) != (
        latest.st_dev, latest.st_ino, latest.st_ctime_ns
    ):
        raise Error("conflict: file changed during operation")


def rename_exclusive(src, old, dst, new):
    # os.rename silently replaces existing files on POSIX. Fail closed where
    # the OS has no atomic exclusive rename primitive.
    libc = ctypes.CDLL(None, use_errno=True)
    if hasattr(libc, "renameat2"):
        fn, flags = libc.renameat2, 1  # Linux RENAME_NOREPLACE
    elif hasattr(libc, "renameatx_np"):
        fn, flags = libc.renameatx_np, 4  # Darwin RENAME_EXCL
    else:
        raise Error("unsupported: atomic exclusive rename unavailable")
    if fn(src, os.fsencode(old), dst, os.fsencode(new), flags):
        err = ctypes.get_errno()
        raise OSError(err, os.strerror(err))


def write_file(parent, name, text, expected):
    data = string(text).encode("utf-8")
    if len(data) > MAX_FILE:
        raise Error("too-large: file exceeds 1 MiB")
    if b"\0" in data:
        raise Error("binary: NUL in text")
    tmp = ".dsh-nsh-" + secrets.token_hex(12)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            if expected is not None:
                current = check_version(parent, name, expected)
                os.fchmod(fd, current.st_mode & 0o777)
            os.fsync(fd)
        if expected is None:
            # link(2) publishes the whole file only if the target is absent.
            try:
                os.link(tmp, name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
            except FileExistsError:
                raise Error("conflict: file already exists")
        else:
            verify_unchanged(parent, name, current)
            os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(tmp, dir_fd=parent)
    return {"version": version(text)}


def scan_directory(fd):
    # Python 3.6 on EL8 cannot pass a descriptor directly to scandir.
    # Keep the lookup bound to the already opened directory, even on rename.
    if os.scandir in os.supports_fd:
        return os.scandir(fd)
    return os.scandir("/proc/self/fd/%d" % fd)


def listing(root, path):
    names = parts(path, allow_root=True)
    entries = []
    truncated = False
    with directory(root, names) as fd, scan_directory(fd) as items:
        for item in items:
            if len(entries) >= MAX_ENTRIES:
                truncated = True
                break
            try:
                entry_path = "/".join(names + [string(item.name)])
                info = item.stat(follow_symlinks=False)
            except (UnicodeError, FileNotFoundError):
                continue
            mode = info.st_mode
            if stat.S_ISDIR(mode):
                kind = "dir"
            elif stat.S_ISREG(mode):
                kind = "file"
            else:
                kind = "link" if stat.S_ISLNK(mode) else "other"
            entries.append({"name": item.name, "path": entry_path, "kind": kind, "size": info.st_size})
    entries.sort(key=lambda e: (e["kind"] != "dir", e["name"].casefold()))
    return {"entries": entries, "truncated": truncated}


def walk_files(root, seconds, visit):
    """Visit regular files under the open workspace, returning True if truncated."""
    pending = collections.deque([[]])
    deadline = time.monotonic() + seconds
    seen = 0
    ignored = {".git", ".nsh", "node_modules", "target", "__pycache__", ".venv"}
    while pending:
        names = pending.popleft()
        try:
            with directory(root, names) as fd, scan_directory(fd) as items:
                for item in items:
                    seen += 1
                    if seen > 20000 or time.monotonic() > deadline:
                        return True
                    try:
                        child = names + [string(item.name)]
                        info = item.stat(follow_symlinks=False)
                        if stat.S_ISDIR(info.st_mode) and item.name not in ignored:
                            pending.append(child)
                        elif stat.S_ISREG(info.st_mode) and visit(fd, child, info):
                            return True
                    except (Error, OSError, UnicodeError):
                        continue
        except OSError:
            continue  # unreadable or removed subdirectory
    return False


def search(root, query):
    if not string(query) or len(query) > 256 or "\n" in query:
        raise Error("request: expected a single-line search of 1 to 256 characters")
    results = []
    total = 0

    def collect(fd, child, info):
        nonlocal total
        if total >= 32 * MAX_FILE:
            return True
        if info.st_size > MAX_FILE:
            return False
        total += info.st_size
        text, _ = read_file(fd, child[-1])
        for line_no, line in enumerate(text.split("\n"), 1):
            pos = line.find(query)
            if pos < 0:
                continue
            start = max(0, pos - 100)
            results.append({"path": "/".join(child), "line": line_no,
                            "text": line[start:start + 480].rstrip("\r")})
            if len(results) >= 200:
                return True
        return False

    truncated = walk_files(root, 3, collect)
    return {"matches": results, "truncated": truncated}


def find_files(root, query):
    """Rank relative paths for @ mentions without opening file contents."""
    if len(string(query)) > 256 or any(c in query for c in "\0\r\n"):
        raise Error("request: expected a single-line filename query of up to 256 characters")
    needle = query.casefold()
    best = []

    def collect(_fd, child, _info):
        path = "/".join(child)
        folded = path.casefold()
        if needle not in folded or len(path.encode()) > 4096 or any(c in path for c in '\r\n"'):
            return False
        name = child[-1].casefold()
        rank = 0 if needle == name else 1 if name.startswith(needle) else 2 if needle in name else 3
        best.append((rank, len(child), folded, path))
        best.sort()
        del best[6:]
        return not needle and len(best) == 6

    # The agent shares its request loop with terminal reads and editor saves.
    walk_files(root, .2, collect)
    return {"paths": [item[-1] for item in best]}


def git(*args, allowed=(0,), limit=MAX_FILE):
    """No shell, interactive prompts, hooks, lazy network fetches or pagers."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1",
               GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
               GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="", LC_ALL="C")
    command = ["git", "--no-pager", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
               "-c", "color.ui=false", "-c", "core.quotePath=false"]
    if args[0] in ("status", "diff"):
        # These commands can invoke a clean filter just to compare the work
        # tree with the index. Disable configured filter commands as well.
        keys, cut = git("config", "-z", "--name-only", "--get-regexp",
                        r"^filter\..*\.(clean|process|required)$", allowed=(0, 1), limit=16384)
        if cut:
            raise Error("git: excessive filter configuration")
        for key in set(keys.split(b"\0")) - {b""}:
            command += ["-c", key.decode() + ("=false" if key.endswith(b".required") else "=")]
    command.extend(args)
    try:
        proc = subprocess.Popen(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, start_new_session=True)
    except FileNotFoundError:
        raise Error("git: Git is unavailable")
    deadline = time.monotonic() + 5
    data = bytearray()
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([proc.stdout], [], [], left)[0]:
                raise Error("git: timed out")
            chunk = os.read(proc.stdout.fileno(), 65536)
            if not chunk:
                break
            data.extend(chunk)
            if len(data) > limit:
                return bytes(data[:limit]), True
        if proc.wait(timeout=max(0, deadline - time.monotonic())) not in allowed:
            raise Error("git: command failed")
    except subprocess.TimeoutExpired:
        raise Error("git: timed out")
    finally:
        proc.stdout.close()
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
    return bytes(data), False


def git_status():
    inside, _ = git("rev-parse", "--is-inside-work-tree", allowed=(0, 128))
    if inside.strip() != b"true":
        return {"isRepo": False, "branch": "", "changes": [], "truncated": False}
    prefix = git("rev-parse", "--show-prefix")[0].decode().rstrip("\n")
    raw, truncated = git("status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all",
                         "--no-renames", "--ignore-submodules=all", "--", ".")
    changes = []
    branch = ""
    for line in raw.split(b"\0")[:-1]:
        if line.startswith(b"# branch.head "):
            branch = line[len(b"# branch.head "):].decode(errors="replace")
            continue
        try:
            if line.startswith(b"? "):
                status, path = "??", line[2:].decode()
            elif line.startswith((b"1 ", b"u ")):
                fields = line.split(b" ", 8 if line.startswith(b"1 ") else 10)
                status, path = fields[1].decode().replace(".", ""), fields[-1].decode()
            else:
                continue
        except UnicodeError:
            continue
        if not path.startswith(prefix):
            continue
        if len(changes) == MAX_ENTRIES:
            truncated = True
            break
        changes.append({"path": path[len(prefix):], "status": status})
    return {"isRepo": True, "branch": branch, "changes": changes, "truncated": truncated}


def git_diff(root, path):
    # A tracked deletion has no current file. Other symlinks/special files
    # must not be treated as untracked file contents.
    names = parts(path)
    with contextlib.suppress(FileNotFoundError):
        with directory(root, names[:-1]) as parent:
            if not stat.S_ISREG(metadata(parent, names[-1]).st_mode):
                raise Error("invalid-path: expected a file")
    options = ["diff", "--relative", "--no-color", "--no-ext-diff", "--no-textconv",
               "--ignore-submodules=all", "--no-renames"]
    staged, cut = git(*options, "--cached", "--", path, limit=MAX_FILE // 2)
    current, more = git(*options, "--", path, limit=MAX_FILE // 2)
    if not staged and not current:
        untracked, _ = git("ls-files", "--others", "--exclude-standard", "-z", "--", path)
        if untracked:
            with directory(root, names[:-1]) as parent:
                text, _ = read_file(parent, names[-1])
            header = "--- /dev/null\n+++ b/" + path + "\n"
            if text:
                body = text[:-1] if text.endswith("\n") else text
                header += "@@ -0,0 +1,%d @@\n" % (body.count("\n") + 1)
                header += "+" + body.replace("\n", "\n+") + "\n"
                if not text.endswith("\n"):
                    header += "\\ No newline at end of file\n"
            raw = header.encode()
            return {"text": raw[:MAX_FILE].decode(errors="replace"), "truncated": len(raw) > MAX_FILE}
    return {"text": (staged + current).decode(errors="replace"), "truncated": cut or more}


def resize(fd, request):
    cols, rows = request.get("cols", 100), request.get("rows", 30)
    if not all(type(n) is int and 1 <= n <= 1000 for n in (rows, cols)):
        raise Error("terminal: invalid size")
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


class Terminal:
    def __init__(self, req):
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self.pending = bytearray()
        self.code = None
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            try:
                # Only the parent sets the size. A late startup ioctl here
                # could overwrite a resize already sent by the client.
                shell = os.environ.get("SHELL", "")
                if not shell.startswith("/") or not os.access(shell, os.X_OK):
                    shell = "/bin/sh"
                os.environ.update(TERM="xterm-256color", PWD=os.getcwd())
                os.execl(shell, shell, "-i")
            finally:
                os._exit(127)
        try:
            os.set_blocking(self.fd, False)
            resize(self.fd, req)
        except Exception:
            self.close()
            raise

    def poll(self):
        if self.code is None:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else -os.WTERMSIG(status)
        return self.code

    def flush(self):
        while self.pending:
            try:
                count = os.write(self.fd, self.pending)
            except BlockingIOError:
                break
            if not count:
                break
            del self.pending[:count]

    def write(self, data):
        if self.poll() is not None:
            raise Error("terminal: shell has exited")
        encoded = string(data).encode()
        if len(encoded) + len(self.pending) > 128 * 1024:
            raise Error("terminal: input buffer full")
        self.pending.extend(encoded)
        self.flush()

    def read(self):
        if self.poll() is None:
            with contextlib.suppress(OSError):
                self.flush()
        data = bytearray()
        while len(data) < 65536:
            try:
                chunk = os.read(self.fd, 65536 - len(data))
            except BlockingIOError:
                break
            except OSError as exc:
                if exc.errno != errno.EIO:
                    raise
                break
            if not chunk:
                break
            data.extend(chunk)
        running = self.code is None or len(data) == 65536
        return {"data": self.decoder.decode(data, final=not running),
                "running": running, "exitCode": None if running else self.code}

    def close(self):
        os.close(self.fd)  # the controlling terminal hangs up its foreground job
        if self.poll() is None:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(self.pid, signal.SIGHUP)
            for _ in range(10):
                if self.poll() is not None:
                    return
                time.sleep(0.01)
            with contextlib.suppress(ProcessLookupError):
                os.kill(self.pid, signal.SIGKILL)
            os.waitpid(self.pid, 0)


class Workspace:
    def __init__(self):
        self.root = None
        self.terms = {}

    def open(self, path):
        if self.root is not None:
            raise Error("already-open: workspace already selected")
        home = os.path.expanduser("~")
        if path == "~" or path.startswith("~/"):
            path = home + path[1:]
        if not path.startswith("/") or ".." in path.split("/") or "\0" in path:
            raise Error("invalid-path: expected absolute directory or ~")
        base = os.open("/", DIRECTORY)
        try:
            with directory(base, [s for s in path.split("/") if s]) as fd:
                os.fchdir(fd)
                self.root = os.dup(fd)
        finally:
            os.close(base)
        try:
            user = pwd.getpwuid(os.getuid()).pw_name
        except KeyError:
            user = str(os.getuid())
        return {"root": os.getcwd(), "home": home, "hostname": socket.gethostname(), "user": user}

    def request(self, req):
        if not isinstance(req, dict):
            raise Error("request: expected an object")
        op = string(req["op"])
        if op == "close":
            return {}
        if op == "open":
            return self.open(string(req["path"]))
        if self.root is None:
            raise Error("not-open: open a workspace first")
        if op == "status":
            return {}
        if op == "list":
            return listing(self.root, req.get("path", ""))
        if op == "git":
            return git_status()
        if op == "diff":
            return git_diff(self.root, req["path"])
        if op == "search":
            return search(self.root, req["query"])
        if op == "findFiles":
            return find_files(self.root, req["query"])
        if op == "termOpen":
            if len(self.terms) >= 8:
                raise Error("terminal: too many open terminals")
            key = secrets.token_hex(12)
            self.terms[key] = Terminal(req)
            return {"id": key}
        if op in ("termRead", "termWrite", "termResize", "termClose"):
            key = string(req["id"])
            term = self.terms.get(key)
            if term is None:
                raise Error("terminal: unknown terminal")
            if op == "termRead":
                return term.read()
            if op == "termWrite":
                term.write(req["data"])
            elif op == "termResize":
                resize(term.fd, req)
            else:
                self.terms.pop(key).close()
            return {}
        names = parts(req["path"])
        name = names[-1]
        with directory(self.root, names[:-1]) as parent:
            if op == "read":
                text, _ = read_file(parent, name)
                return {"text": text, "version": version(text)}
            if op == "write":
                return write_file(parent, name, req["text"], req["version"])
            if op == "mkdir":
                os.mkdir(name, dir_fd=parent)
            elif op == "rename":
                metadata(parent, name)
                dest = parts(req["to"])
                with directory(self.root, dest[:-1]) as target:
                    rename_exclusive(parent, name, target, dest[-1])
            elif op == "delete":
                if stat.S_ISDIR(metadata(parent, name).st_mode):
                    if req.get("version") is not None:
                        raise Error("conflict: file was replaced with a directory")
                    os.rmdir(name, dir_fd=parent)
                else:
                    current = check_version(parent, name, req.get("version"))
                    verify_unchanged(parent, name, current)
                    os.unlink(name, dir_fd=parent)
            else:
                raise Error("request: unknown operation")
        return {}

    def close(self):
        for term in self.terms.values():
            with contextlib.suppress(OSError):
                term.close()
        if self.root is not None:
            os.close(self.root)


def main():
    workspace = Workspace()
    stream = sys.stdin.buffer
    try:
        while True:
            line = stream.readline(MAX_LINE + 1)
            if not line:
                break
            closing = False
            try:
                if len(line) > MAX_LINE:
                    while line and not line.endswith(b"\n"):
                        line = stream.readline(MAX_LINE + 1)
                    raise Error("too-large: request exceeds 8 MiB")
                req = json.loads(line)
                reply = {"ok": True, "result": workspace.request(req)}
                closing = req.get("op") == "close"
            except Error as exc:
                reply = {"ok": False, "error": str(exc)}
            except OSError as exc:
                code = {errno.ENOENT: "not-found", errno.EEXIST: "already-exists",
                        errno.ENOTEMPTY: "not-empty", errno.ELOOP: "invalid-path",
                        errno.ENOTDIR: "invalid-path", errno.EACCES: "permission-denied",
                        errno.EPERM: "permission-denied"}.get(exc.errno, "io")
                reply = {"ok": False, "error": code + ": " + str(exc.strerror)}
            except (ValueError, KeyError, TypeError, RecursionError, OverflowError):
                reply = {"ok": False, "error": "request: invalid JSON or parameters"}
            payload = json.dumps(reply, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace")
            if len(payload) >= MAX_LINE:
                payload = b'{"ok":false,"error":"too-large: response exceeds 8 MiB"}'
            sys.stdout.buffer.write(payload + b"\n")
            sys.stdout.buffer.flush()
            if closing:
                break
    except BrokenPipeError:
        pass
    finally:
        workspace.close()


if __name__ == "__main__":
    main()
