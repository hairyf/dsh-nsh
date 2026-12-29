"""Run with python3 test_agent.py on POSIX. Never connects to an SSH host."""

import json
import os
from pathlib import Path
import runpy
import select
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock


AGENT = Path(__file__).with_name("agent.py").read_bytes()


@unittest.skipUnless(sys.platform.startswith("linux"), "requires Linux procfs")
class LegacyScanTests(unittest.TestCase):
    def test_platform_python_scan_stays_on_original_directory(self):
        agent = runpy.run_path(str(Path(__file__).with_name("agent.py")))
        with tempfile.TemporaryDirectory() as home:
            root = Path(home) / "project"
            root.mkdir()
            (root / "file").write_text("workspace")
            fd = os.open(str(root), agent["DIRECTORY"])
            try:
                root.rename(Path(home) / "moved")
                root.mkdir()
                (root / "other").write_text("unrelated")
                with mock.patch.object(os, "supports_fd", os.supports_fd - {os.scandir}):
                    entries = agent["listing"](fd, "")["entries"]
                    self.assertEqual([item["name"] for item in entries], ["file"])
                    self.assertEqual(agent["find_files"](fd, "")["paths"], ["file"])
            finally:
                os.close(fd)


@unittest.skipUnless(os.name == "posix", "requires a POSIX host")
class AgentTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.root = self.home / "project space"
        self.root.mkdir()
        self.env = dict(PATH=os.defpath, HOME=str(self.home), SHELL="/bin/sh",
                        LANG="C.UTF-8", GIT_CONFIG_NOSYSTEM="1")
        loader = "import sys; exec(sys.stdin.buffer.read(%d))" % len(AGENT)
        self.proc = subprocess.Popen(
            [sys.executable, "-I", "-u", "-c", loader], env=self.env, cwd=self.home,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        self.addCleanup(self.cleanup_agent)
        self.proc.stdin.write(AGENT)

    def cleanup_agent(self):
        if not self.proc.stdin.closed:
            self.proc.stdin.close()
        try:
            code = self.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
            self.fail("agent remained live after EOF")
        finally:
            self.proc.stdout.close()
            stderr = self.proc.stderr.read()
            self.proc.stderr.close()
        self.assertEqual(code, 0, stderr)
        self.assertEqual(stderr, b"")

    def send(self, op, **kwargs):
        data = json.dumps(dict(op=op, **kwargs)).encode() + b"\n"
        self.proc.stdin.write(data)
        self.proc.stdin.flush()
        self.assertTrue(select.select([self.proc.stdout], [], [], 8)[0], op)
        line = self.proc.stdout.readline()
        self.assertTrue(line, op)
        return json.loads(line)

    def call(self, op, **kwargs):
        reply = self.send(op, **kwargs)
        self.assertTrue(reply["ok"], reply)
        return reply["result"]

    def fails(self, op, code, **kwargs):
        reply = self.send(op, **kwargs)
        self.assertFalse(reply["ok"], op)
        self.assertTrue(reply["error"].startswith(code + ":"), reply)

    def open(self):
        result = self.call("open", path="~/project space")
        self.assertEqual(result["home"], str(self.home))
        self.assertEqual(result["root"], str(self.root))
        self.assertTrue(result["user"])
        self.assertTrue(result["hostname"])

    def test_root_and_protocol(self):
        self.fails("list", "not-open", path="")
        self.fails("status", "not-open")
        self.fails("open", "invalid-path", path=".")
        self.fails("open", "invalid-path", path="~/../etc")
        self.open()
        self.assertEqual(self.call("status"), {})
        self.fails("open", "already-open", path="~")
        self.fails("read", "request")
        self.proc.stdin.write(b"{\n")
        self.proc.stdin.flush()
        self.assertFalse(json.loads(self.proc.stdout.readline())["ok"])
        self.assertEqual(self.call("list", path="."), {"entries": [], "truncated": False})
        self.assertEqual(self.call("close"), {})
        self.assertEqual(self.proc.wait(timeout=3), 0)

    def test_save_delete_conflicts_and_modes(self):
        self.open()
        self.call("mkdir", path="src")
        name = "src/not a shell; \u6587\u4ef6"
        file = self.root / name
        text = "Hello\r\n\U0001f344\n"
        initial = self.call("write", path=name, text=text, version=None)["version"]
        self.assertEqual(file.read_bytes(), text.encode())
        file.chmod(0o751)
        self.fails("write", "conflict", path=name, text="", version=None)
        self.assertEqual(self.call("read", path=name), {"text": text, "version": initial})
        changed = self.call("write", path=name, text="updated", version=initial)["version"]
        self.assertNotEqual(initial, changed)
        self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o751)
        file.write_text("concurrent change")
        self.fails("write", "conflict", path=name, text="mine", version=changed)
        self.fails("delete", "conflict", path=name, version=changed)
        self.fails("delete", "conflict", path=name)
        self.assertEqual(file.read_text(), "concurrent change")
        self.assertEqual(len(self.call("list", path="src")["entries"]), 1)
        self.fails("delete", "not-empty", path="src")
        self.fails("rename", "already-exists", path=name, to="src")
        self.call("rename", path=name, to="moved")
        self.fails("delete", "conflict", path="src", version=changed)
        self.call("delete", path="src")
        self.call("delete", path="moved", version=self.call("read", path="moved")["version"])
        self.assertEqual(list(self.root.iterdir()), [])

    def test_traversal_and_special_files(self):
        secret = self.home / "outside"
        secret.write_text("private")
        (self.root / "file").symlink_to(secret)
        (self.root / "dir").symlink_to(self.home)
        (self.root / "ok").write_text("ok")
        os.mkfifo(self.root / "pipe")
        self.open()
        for path in ("", ".", "dir/../ok", "../outside", "/etc/passwd", "a//b", "file",
                     "dir/outside", "pipe", "a\x00b"):
            self.fails("read", "invalid-path", path=path)
        self.fails("write", "invalid-path", path="file", text="bad", version="v")
        self.fails("write", "invalid-path", path="dir/test", text="bad", version=None)
        self.fails("mkdir", "invalid-path", path="dir/test")
        self.fails("delete", "invalid-path", path="file")
        self.fails("rename", "invalid-path", path="ok", to="dir/test")
        self.fails("diff", "invalid-path", path="dir/outside")
        self.assertFalse(self.call("search", query="private")["matches"])
        self.assertEqual(self.call("findFiles", query="")["paths"], ["ok"])
        self.assertEqual(self.call("findFiles", query="outside")["paths"], [])
        self.assertEqual(secret.read_text(), "private")
        self.assertFalse((self.home / "test").exists())
        entries = {e["path"]: e["kind"] for e in self.call("list", path="")["entries"]}
        self.assertEqual(entries, {"dir": "link", "file": "link", "ok": "file", "pipe": "other"})

    def test_text_limits_and_literal_search(self):
        self.open()
        for bad in (b"text\x00", b"\xff"):
            (self.root / "bin").write_bytes(bad)
            self.fails("read", "binary", path="bin")
        big = "x" * 1048576
        self.call("write", path="big", text=big, version=None)
        self.assertEqual(len(self.call("read", path="big")["text"]), 1048576)
        self.fails("write", "too-large", path="huge", text=big + "!", version=None)
        (self.root / "huge").write_text(big + "!")
        self.fails("read", "too-large", path="huge")
        (self.root / "sub").mkdir()
        (self.root / "sub" / "literal").write_text("first\n[a].*\nlast\n")
        result = self.call("search", query="[a].*")
        self.assertEqual(result["matches"], [{"path": "sub/literal", "line": 2, "text": "[a].*"}])
        self.assertFalse(result["truncated"])
        (self.root / "many").write_text("needle\n" * 300)
        result = self.call("search", query="needle")
        self.assertEqual(len(result["matches"]), 200)
        self.assertTrue(result["truncated"])

    def test_find_files_for_mentions(self):
        self.fails("findFiles", "not-open", query="")
        self.open()
        for query in (None, "x" * 257, "\n", "\r", "bad\x00name"):
            self.fails("findFiles", "request", query=query)
        self.assertEqual(self.call("findFiles", query=""), {"paths": []})
        for folder in ("src", "module", "node_modules", ".git"):
            (self.root / folder).mkdir()
        for path in ("src/Module", "module/index.ts", "otherMODULE.ts", "ModuleTest.ts",
                     "node_modules/module.ts", ".git/module", "src/\u6587\u4ef6 [0].ts"):
            (self.root / path).write_text("not a filename")
        self.assertEqual(self.call("findFiles", query="MODULE")["paths"], [
            "src/Module", "ModuleTest.ts", "otherMODULE.ts", "module/index.ts"
        ])
        self.assertEqual(self.call("findFiles", query="SRC/\u6587")["paths"], ["src/\u6587\u4ef6 [0].ts"])
        self.assertEqual(self.call("findFiles", query="[0]")["paths"], ["src/\u6587\u4ef6 [0].ts"])
        self.assertEqual(self.call("findFiles", query="not a filename")["paths"], [])
        for index in range(10):
            (self.root / ("test%d.py" % index)).touch()
        self.assertEqual(len(self.call("findFiles", query="")["paths"]), 6)
        self.assertEqual(self.call("findFiles", query="test")["paths"], ["test%d.py" % i for i in range(6)])

    def test_listing_and_terminal_input_bounds(self):
        self.open()
        for index in range(1005):
            (self.root / str(index)).touch()
        result = self.call("list", path="")
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["entries"]), 1000)
        key = self.call("termOpen")["id"]
        self.fails("termWrite", "terminal", id=key, data="!" * 140000)
        self.fails("termResize", "terminal", id=key, rows=-1, cols=80)
        self.call("termClose", id=key)

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_git_relative_paths_diff_and_no_external_tools(self):
        self.open()
        self.assertFalse(self.call("git")["isRepo"])

        def git(*args):
            subprocess.run(["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid",
                            *args], cwd=self.home, env=self.env, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, check=True)

        git("init", "-q")
        git("symbolic-ref", "HEAD", "refs/heads/local-test")
        tracked = self.root / "-file :[ab] *.txt"
        tracked.write_text("old\n")
        (self.root / "gone").mkdir()
        removed = self.root / "gone" / "deleted"
        removed.write_text("gone\n")
        (self.home / ".gitattributes").write_text("*.txt filter=tool diff=tool\n")
        outside = self.home / "not displayed"
        outside.write_text("old")
        git("add", ".")
        git("commit", "-qm", "initial")
        tracked.write_text("staged\n")
        git("add", ".")
        tracked.write_text("working\n")
        removed.unlink()
        removed.parent.rmdir()
        outside.write_text("changed")
        new = self.root / "new ; touch marker"
        new.write_text("new file\n")
        tool = self.home / "unwanted"
        tool.write_text("#!/bin/sh\ntouch \"$HOME/ran\"\nexit 1\n")
        tool.chmod(0o700)
        git("config", "diff.external", str(tool))
        git("config", "diff.tool.textconv", str(tool))
        git("config", "filter.tool.clean", str(tool))
        git("config", "filter.tool.required", "true")
        git("config", "core.fsmonitor", str(tool))
        result = self.call("git")
        self.assertTrue(result["isRepo"])
        self.assertEqual(result["branch"], "local-test")
        self.assertEqual({x["path"]: x["status"] for x in result["changes"]},
                         {tracked.name: "MM", new.name: "??", "gone/deleted": "D"})
        diff = self.call("diff", path=tracked.name)
        self.assertFalse(diff["truncated"])
        self.assertIn("+staged", diff["text"])
        self.assertIn("+working", diff["text"])
        self.assertIn("+new file", self.call("diff", path=new.name)["text"])
        self.assertIn("-gone", self.call("diff", path="gone/deleted")["text"])
        self.assertFalse((self.home / "ran").exists())
        self.assertFalse((self.root / "marker").exists())

    def read_until(self, key, predicate):
        output = ""
        for _ in range(150):
            result = self.call("termRead", id=key)
            output += result["data"]
            if predicate(output, result):
                return output, result
            time.sleep(0.02)
        self.fail("terminal did not respond: " + repr(output[-500:]))

    def test_pty_resize_input_and_exit(self):
        self.open()
        key = self.call("termOpen", rows=25, cols=92)["id"]
        self.call("termResize", id=key, rows=45, cols=120)
        self.call("termWrite", id=key, data="pwd; stty size; printf 'sentinel\\n'; exit 7\n")
        output, result = self.read_until(key, lambda _, r: not r["running"])
        self.assertIn(str(self.root), output)
        self.assertIn("45 120", output)
        self.assertIn("sentinel", output)
        self.assertEqual(result["exitCode"], 7)
        self.call("termClose", id=key)
        self.fails("termRead", "terminal", id=key)

    def test_pty_is_reaped_on_disconnect(self):
        self.open()
        key = self.call("termOpen")["id"]
        self.call("termWrite", id=key, data="echo $$ > shell-pid\n")
        file = self.root / "shell-pid"
        self.read_until(key, lambda *_: file.is_file() and file.stat().st_size)
        pid = int(file.read_text())
        self.proc.stdin.close()
        self.assertEqual(self.proc.wait(timeout=3), 0)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)


if __name__ == "__main__":
    unittest.main()
