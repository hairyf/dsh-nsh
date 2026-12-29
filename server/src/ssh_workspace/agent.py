"""One SSH workspace per process. JSON lines on stdio, terminal bytes on PTYs."""

import base64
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

# One workspace per process. Filesystems without unnamed inodes need a
# short-lived directory entry. Hide only our own live files, never a prefix.
_named_uploads = {}


def active_upload(name, info):
    expected = _named_uploads.get(name)
    return expected is not None and os.path.samestat(expected, info)


def upload_record(root, prefix, line):
    if not line.startswith(b"? " + prefix):
        return False
    path = os.fsdecode(line[2 + len(prefix):])
    if os.path.basename(path) not in _named_uploads:
        return False
    try:
        names = parts(path)
        with directory(root, names[:-1]) as fd:
            return active_upload(names[-1], metadata(fd, names[-1]))
    except (Error, OSError, UnicodeError):
        return False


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


def file_stamp(info):
    if not stat.S_ISREG(info.st_mode):
        raise Error("invalid-path: expected a regular file")
    return "stat:%d:%d:%d:%d:%d" % (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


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
    if (not os.path.samestat(current, latest) or current.st_size != latest.st_size
            or current.st_mtime_ns != latest.st_mtime_ns or current.st_ctime_ns != latest.st_ctime_ns):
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
            try:
                entry_path = "/".join(names + [string(item.name)])
                info = item.stat(follow_symlinks=False)
            except (UnicodeError, FileNotFoundError):
                continue
            if active_upload(item.name, info):
                continue
            if len(entries) >= MAX_ENTRIES:
                truncated = True
                break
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
                        elif (stat.S_ISREG(info.st_mode) and not active_upload(item.name, info)
                              and visit(fd, child, info)):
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


def git(*args, allowed=(0,), limit=MAX_FILE, config=(), timeout=5):
    """No shell, interactive prompts, hooks, lazy network fetches or pagers."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0", GIT_LITERAL_PATHSPECS="1",
               GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
               GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="", LC_ALL="C")
    if args[:2] == ("config", "--global"):
        # Read individual settings, never enable global hooks or helpers.
        del env["GIT_CONFIG_GLOBAL"]
    if args[0] == "push":
        env.update(GIT_ALLOW_PROTOCOL="ssh:https:file", GIT_ASKPASS="/bin/false",
                   SSH_ASKPASS="/bin/false", SSH_ASKPASS_REQUIRE="never",
                   GIT_SSH_COMMAND="ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "
                                   "-o ConnectTimeout=10 -o ClearAllForwardings=yes -o ForwardAgent=no")
    command = ["git", "--no-pager", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
               "-c", "color.ui=false", "-c", "core.quotePath=false", "-c", "gc.auto=0"]
    for item in config:
        command += ["-c", item]
    if args[0] in ("status", "diff", "add", "reset", "checkout-index", "commit"):
        # These commands can invoke a clean filter just to compare the work
        # tree with the index. Disable configured filter commands as well.
        keys, cut = git("config", "-z", "--name-only", "--get-regexp",
                        r"^filter\..*\.(clean|smudge|process|required)$", allowed=(0, 1), limit=16384)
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
    deadline = time.monotonic() + timeout
    data = bytearray()
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([proc.stdout], [], [], left)[0]:
                raise Error("git-timeout: check repository state before retrying")
            chunk = os.read(proc.stdout.fileno(), 65536)
            if not chunk:
                break
            data.extend(chunk)
            if len(data) > limit:
                return bytes(data[:limit]), True
        if proc.wait(timeout=max(0, deadline - time.monotonic())) not in allowed:
            raise Error("git: command failed")
    except subprocess.TimeoutExpired:
        raise Error("git-timeout: check repository state before retrying")
    finally:
        proc.stdout.close()
        if proc.returncode is None:
            # Let Git remove locks on an interrupted write before forcing
            # the entire process group (including any transport) to exit.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGTERM)
                time.sleep(.1)
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
    return bytes(data), False


def push_target(branch, fingerprint):
    # Pick a named remote from the repository, never a URL/refspec supplied by
    # a client. Include the resolved push URL in the guard, not the response.
    data, cut = git("config", "-z", "--get-regexp",
                    r"^(branch\..*\.(remote|pushremote|merge)|remote\.pushdefault|remote\..*\.url)$",
                    allowed=(0, 1), limit=65536)
    if cut:
        return None
    values = {}
    remotes = set()
    for entry in data.split(b"\0")[:-1]:
        key, _, value = entry.partition(b"\n")
        name = key.decode(errors="replace")
        if name.startswith("remote.") and name.endswith(".url"):
            remotes.add(name[7:-4])
        else:
            values[name] = value.decode(errors="replace")
    prefix = "branch." + branch + "."
    upstream = values.get(prefix + "remote")
    remote = (values.get(prefix + "pushremote") or values.get("remote.pushdefault")
              or upstream or ("origin" if "origin" in remotes else
                              next(iter(remotes)) if len(remotes) == 1 else None))
    if (remote not in remotes or not remote or remote.startswith("-")
            or not all(c.isalnum() or c in "-_." for c in remote)):
        return None
    ref = values.get(prefix + "merge", "") if remote == upstream else ""
    target = ref[11:] if ref.startswith("refs/heads/") else branch
    urls, cut = git("remote", "get-url", "--push", "--all", remote, limit=16384)
    if cut or len(urls.splitlines()) != 1:
        return None
    fingerprint.update(urls)
    fingerprint.update((remote + "\0" + target).encode())
    return {"remote": remote, "branch": target}


def git_status(root):
    inside, _ = git("rev-parse", "--is-inside-work-tree", allowed=(0, 128))
    if inside.strip() != b"true":
        return {"isRepo": False, "branch": "", "changes": [], "truncated": False}
    prefix = git("rev-parse", "--show-prefix")[0].decode().rstrip("\n")
    raw, truncated = git("status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all",
                         "--no-renames", "--ignore-submodules=dirty", "--", ".")
    if _named_uploads:
        git_prefix = prefix.encode()
        raw = b"\0".join(line for line in raw.split(b"\0")
                         if not upload_record(root, git_prefix, line))
    changes = {}
    branch = head = ""
    fingerprint = hashlib.sha256(raw)
    # Only a full worktree can review every entry that a commit would include.
    at_root = not prefix and not os.path.islink(".git") and os.path.exists(".git")
    for line in raw.split(b"\0")[:-1]:
        if line.startswith(b"# branch.oid "):
            head = line[len(b"# branch.oid "):].decode()
            continue
        if line.startswith(b"# branch.head "):
            branch = line[len(b"# branch.head "):].decode(errors="replace")
            continue
        try:
            if line.startswith(b"? "):
                x, y, path, regular = ".", "?", line[2:].decode(), False
            elif line.startswith((b"1 ", b"u ")):
                fields = line.split(b" ", 8 if line.startswith(b"1 ") else 10)
                x, y = fields[1].decode() if line.startswith(b"1 ") else "UU"
                path = fields[-1].decode()
                regular = fields[4] in (b"100644", b"100755")
            else:
                continue
        except UnicodeError:
            truncated = True
            continue
        if not path.startswith(prefix):
            continue
        path = path[len(prefix):]
        if len(changes) == MAX_ENTRIES:
            truncated = True
            break
        # A staged deletion can also have an untracked replacement.
        entry = changes.setdefault(path, {"path": path, "staged": False, "unstaged": False})
        if x not in (".", "U"):
            entry["staged"] = True
            entry["indexStatus"] = x
        if y != ".":
            entry["unstaged"] = True
            entry["worktreeStatus"] = y
        entry["status"] = "??" if y == "?" else (x + y).replace(".", "")
        entry["discardable"] = regular and y in ("M", "D")
        if at_root and y != ".":
            # Porcelain contains the exact index blob ID but not the worktree
            # contents. Detect edits, replacements and mode changes after review.
            try:
                names = parts(path)
                with directory(root, names[:-1]) as parent:
                    info = metadata(parent, names[-1])
                if not stat.S_ISREG(info.st_mode):
                    raise Error("invalid-path: expected a regular file")
                fingerprint.update(repr((info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns,
                                         info.st_ctime_ns, info.st_mode)).encode())
            except FileNotFoundError:
                fingerprint.update(b"missing")
            except (Error, OSError):
                entry["unsupported"] = True
                entry["discardable"] = False
    writable = at_root and not truncated
    push = None
    if writable and branch and branch != "(detached)" and head != "(initial)":
        push = push_target(branch, fingerprint)
    return {"isRepo": True, "branch": branch, "changes": list(changes.values()),
            "truncated": truncated, "writable": writable, "fingerprint": fingerprint.hexdigest(),
            "head": "" if head == "(initial)" else head, "push": push}


def git_setting(key, *options):
    # --local omits our own command-line override of core.hooksPath.
    source = ("--local", "--includes") if key == "core.hooksPath" else ()
    value = git("config", *source, *options, "--get", key, allowed=(0, 1))[0]
    if not value:
        value = git("config", "--global", "--no-includes", *options, "--get", key,
                    allowed=(0, 1))[0]
    return value.decode().strip()


def git_write(root, op, req):
    status = git_status(root)
    if not status.get("writable"):
        raise Error("git-root: open the repository root and review all changes")
    if string(req["expected"]) != status["fingerprint"]:
        raise Error("conflict: refresh changes before continuing")
    changes = status["changes"]
    if op in ("gitStage", "gitDiscard"):
        path = string(req["path"])
        parts(path)
        change = next((item for item in changes if item["path"] == path), None)
        if not change or change.get("unsupported"):
            raise Error("invalid-path: expected a changed regular file")
        if op == "gitDiscard" or req.get("stage") is True:
            # Never bypass a required conversion such as LFS by storing raw
            # worktree data or restoring its pointer as the user's file.
            attr, cut = git("check-attr", "-z", "filter", "--", path)
            fields = attr.split(b"\0")
            if cut or len(fields) != 4 or fields[2] not in (b"unspecified", b"unset"):
                raise Error("git-filter: use a terminal for files with external filters")
        if op == "gitDiscard":
            if not change["discardable"] or req.get("confirmed") is not True:
                raise Error("request: confirm restoring a tracked file from the index")
            git("checkout-index", "--force", "--", path, timeout=15)
        elif req.get("stage") is True and change["unstaged"]:
            git("add", "-A", "--", path, timeout=15)
        elif req.get("stage") is False and change["staged"]:
            git("reset", "-q", "--", path, timeout=15)
        else:
            raise Error("request: invalid staging operation")
        return {}
    if op == "gitCommit":
        message = string(req["message"]).strip()
        if not message or "\0" in message or len(message.encode()) > 16384:
            raise Error("git-message: invalid commit message")
        if not any(item["staged"] for item in changes):
            raise Error("git-empty: stage changes first")
        if git_setting("commit.gpgSign", "--bool") == "true":
            raise Error("git-signing: use a terminal for signed commits")
        identity = []
        for key in ("user.name", "user.email"):
            value = git_setting(key)
            if not value:
                raise Error("git-identity: configure user.name and user.email on the remote host")
            identity.append(key + "=" + value)
        git("commit", "-q", "--no-gpg-sign", "-m", message, config=identity, timeout=15)
        return {"hash": git("rev-parse", "HEAD")[0].decode().strip()}
    target = status["push"]
    if op != "gitPush" or not target or req.get("target") != target:
        raise Error("git-push-target: confirm the configured remote and branch")
    if git_setting("push.gpgSign").lower() not in ("", "false", "off", "no", "0"):
        raise Error("git-signing: use a terminal for signed pushes")
    # A pre-push hook may upload LFS objects or enforce repository policy.
    # Do not run it in the agent or publish a branch while skipping it.
    hooks = git_setting("core.hooksPath", "--path")
    if not hooks:
        common = git("rev-parse", "--git-common-dir")[0].decode().rstrip("\n")
        hooks = os.path.join(common, "hooks")
    if os.access(os.path.join(hooks, "pre-push"), os.X_OK):
        raise Error("git-push-hook: push from a terminal to run the repository hook")
    # A fully-qualified, non-forced refspec pins the reviewed commit, even
    # if another terminal switches branches while the connection is opening.
    remote = target["remote"]
    ref = "refs/heads/" + target["branch"]
    git("check-ref-format", ref)
    git("push", "--quiet", "--no-follow-tags", "--no-recurse-submodules", "--no-signed",
        "--receive-pack=git-receive-pack", "--", remote, status["head"] + ":" + ref,
        config=("credential.helper=", "credential.interactive=false", "push.pushOption=",
                "remote." + remote + ".mirror=false"), timeout=30)
    return {}


def git_diff(root, path, scope):
    # A tracked deletion has no current file. Other symlinks/special files
    # must not be treated as untracked file contents.
    names = parts(path)
    with contextlib.suppress(FileNotFoundError):
        with directory(root, names[:-1]) as parent:
            if not stat.S_ISREG(metadata(parent, names[-1]).st_mode):
                raise Error("invalid-path: expected a file")
    options = ["diff", "--relative", "--no-color", "--no-ext-diff", "--no-textconv",
               "--ignore-submodules=dirty", "--no-renames"]
    staged = current = b""
    cut = more = False
    if scope != "unstaged":
        staged, cut = git(*options, "--cached", "--", path, limit=MAX_FILE // 2)
    if scope != "staged":
        current, more = git(*options, "--", path, limit=MAX_FILE // 2)
    if not current and scope != "staged":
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
            limit = MAX_FILE - len(staged)
            current, more = raw[:limit], len(raw) > limit
    return {"text": (staged + current).decode(errors="replace"), "truncated": cut or more,
            "split": len(staged.decode(errors="replace").encode("utf-16-le")) // 2
                     if staged and current else 0}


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


class Transfer:
    """Bound to an open directory, never a path supplied by the peer twice."""
    def __init__(self, root, req):
        names = parts(req["path"])
        self.name = names[-1]
        self.tmp = None
        self.file = None
        self.initial = None
        self.upload = req["action"] == "upload"
        with directory(root, names[:-1]) as parent:
            self.parent = os.dup(parent)
        try:
            if self.upload:
                self.size = int(req["size"])
                try:
                    os.stat(self.name, dir_fd=self.parent, follow_symlinks=False)
                except FileNotFoundError:
                    pass
                else:
                    raise Error("already-exists: choose another name")
                fd = None
                if getattr(os, "O_TMPFILE", 0) and os.path.isdir("/proc/self/fd"):
                    with contextlib.suppress(OSError):
                        fd = os.open(".", os.O_TMPFILE | os.O_WRONLY, 0o600, dir_fd=self.parent)
                if fd is None:
                    tmp = ".nsh-upload-" + secrets.token_hex(16)
                    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=self.parent)
                    self.tmp = tmp
                self.file = os.fdopen(fd, "wb")
                self.initial = os.fstat(fd)
                if self.tmp:
                    _named_uploads[self.tmp] = self.initial
            else:
                if not stat.S_ISREG(metadata(self.parent, self.name).st_mode):
                    raise Error("invalid-path: expected a regular file")
                fd = os.open(self.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY,
                             dir_fd=self.parent)
                self.file = os.fdopen(fd, "rb")
                self.initial = os.fstat(fd)
                if not stat.S_ISREG(self.initial.st_mode):
                    raise Error("invalid-path: expected a regular file")
                self.size = self.initial.st_size
            if not 0 <= self.size <= 2 * 1024 ** 3:
                raise Error("transfer-limit")
        except Exception:
            self.close()
            raise

    def close(self):
        try:
            if self.file:
                self.file.close()
        finally:
            if self.tmp:
                _named_uploads.pop(self.tmp, None)
                with contextlib.suppress(OSError):
                    current = os.stat(self.tmp, dir_fd=self.parent, follow_symlinks=False)
                    if self.initial is None or os.path.samestat(current, self.initial):
                        os.unlink(self.tmp, dir_fd=self.parent)
            os.close(self.parent)

    def step(self, req):
        action = req["action"]
        offset = self.file.tell()
        if action == "finish":
            if offset != self.size:
                raise Error("transfer-changed")
            if self.upload:
                self.file.flush()
                os.fsync(self.file.fileno())
                current = (os.stat(self.tmp, dir_fd=self.parent, follow_symlinks=False)
                           if self.tmp else os.fstat(self.file.fileno()))
                if not os.path.samestat(current, self.initial) or current.st_size != self.size:
                    raise Error("transfer-changed")
                if self.tmp:
                    os.link(self.tmp, self.name, src_dir_fd=self.parent,
                            dst_dir_fd=self.parent, follow_symlinks=False)
                else:
                    # dst_dir_fd selects linkat. Follow only our open /proc fd,
                    # publishing the complete inode without overwriting a peer.
                    os.link("/proc/self/fd/%d" % self.file.fileno(), self.name,
                            dst_dir_fd=self.parent, follow_symlinks=True)
            else:
                verify_unchanged(self.parent, self.name, self.initial)
            return {}
        if req.get("offset") != offset:
            raise Error("transfer-changed")
        if action == "read" and not self.upload:
            data = self.file.read(min(384 * 1024, self.size - offset))
            return {"data": base64.b64encode(data).decode("ascii")}
        if action == "write" and self.upload:
            data = base64.b64decode(string(req["data"]), validate=True)
            if not 0 < len(data) <= min(384 * 1024, self.size - offset):
                raise Error("transfer-changed")
            self.file.write(data)
            return {}
        raise Error("request: invalid transfer action")


class Workspace:
    def __init__(self):
        self.root = None
        self.terms = {}
        self.transfers = {}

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
            return git_status(self.root)
        if op in ("gitStage", "gitDiscard", "gitCommit", "gitPush"):
            return git_write(self.root, op, req)
        if op == "diff":
            return git_diff(self.root, req["path"], req.get("scope", "all"))
        if op == "search":
            return search(self.root, req["query"])
        if op == "findFiles":
            return find_files(self.root, req["query"])
        if op == "transfer":
            token = string(req["token"])
            action = req["action"]
            if action == "cancel":
                item = self.transfers.pop(token, None)
                if item:
                    item.close()
                return {}
            if action in ("upload", "download"):
                if len(self.transfers) >= 4 or token in self.transfers:
                    raise Error("transfer-busy")
                item = Transfer(self.root, req)
                self.transfers[token] = item
                return {"size": item.size}
            item = self.transfers[token]
            try:
                return item.step(req)
            finally:
                if action == "finish":
                    self.transfers.pop(token).close()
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
                if req.get("versionOnly") is True:
                    return {"version": file_stamp(metadata(parent, name))}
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
                    expected = req.get("version")
                    if isinstance(expected, str) and expected.startswith("stat:"):
                        current = metadata(parent, name)
                        if file_stamp(current) != expected:
                            raise Error("conflict: file changed before deletion")
                    else:
                        current = check_version(parent, name, expected)
                    verify_unchanged(parent, name, current)
                    os.unlink(name, dir_fd=parent)
            else:
                raise Error("request: unknown operation")
        return {}

    def close(self):
        for item in self.transfers.values():
            with contextlib.suppress(OSError):
                item.close()
        self.transfers.clear()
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
