"""Run with python3 test_agent.py on POSIX. Never connects to an SSH host."""

import base64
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

    def test_binary_transfer_chunks_are_atomic_and_never_clobber(self):
        self.open()
        payload = bytes(range(256)) * 5000
        name = "文 档.bin"
        def xfer(action, **kwargs):
            return self.call("transfer", token="stream", action=action, **kwargs)
        xfer("upload", path=name, size=len(payload))
        for i in range(0, len(payload), 320000):
            self.assertFalse((self.root / name).exists())
            xfer("write", offset=i, data=base64.b64encode(payload[i:i + 320000]).decode())
        xfer("finish")
        self.assertEqual((self.root / name).read_bytes(), payload)
        self.fails("transfer", "already-exists", token="stream", action="upload", path=name, size=0)
        size = xfer("download", path=name)["size"]
        downloaded = bytearray()
        while len(downloaded) < size:
            data = xfer("read", offset=len(downloaded))["data"]
            self.assertTrue(data)
            downloaded.extend(base64.b64decode(data))
        xfer("finish")
        self.assertEqual(downloaded, payload)
        stamp = self.call("read", path=name, versionOnly=True)["version"]
        (self.root / name).write_bytes(b"new\0data")
        self.fails("delete", "conflict", path=name, version=stamp)
        self.assertEqual((self.root / name).read_bytes(), b"new\0data")
        stamp = self.call("read", path=name, versionOnly=True)["version"]
        self.call("delete", path=name, version=stamp)
        self.assertFalse((self.root / name).exists())
        xfer("upload", path="empty", size=0)
        xfer("finish")
        self.assertEqual((self.root / "empty").read_bytes(), b"")
        xfer("upload", path="cancelled", size=120)
        xfer("cancel")
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["empty"])

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_upload_visibility_and_review_fingerprint(self):
        self.fixture_git("init", "-q")
        agent = runpy.run_path(str(Path(__file__).with_name("agent.py")))
        self.addCleanup(os.chdir, os.getcwd())
        workspace = agent["Workspace"]()
        self.addCleanup(workspace.close)
        workspace.open(str(self.root))
        payload = b"payload-in-progress" * 1024
        with mock.patch.dict(os.environ, self.env, clear=True):
            for fallback in (False, True):
                folder = "named" if fallback else "default"
                directory = self.root / folder
                directory.mkdir()
                visible = ".nsh-upload-" + "a" * 32
                (directory / visible).write_text("user file")
                before = agent["git_status"](workspace.root)

                def transfer(action, **kwargs):
                    workspace.request(dict(op="transfer", token="stream", action=action, **kwargs))

                flags = 0 if fallback else getattr(os, "O_TMPFILE", 0)
                with mock.patch.object(os, "O_TMPFILE", flags, create=True):
                    transfer("upload", path=folder + "/final", size=len(payload))
                if workspace.transfers["stream"].tmp is None:
                    self.assertFalse(fallback)
                    self.assertEqual(list(directory.iterdir()), [directory / visible])
                else:
                    self.assertEqual(len(list(directory.iterdir())), 2)
                transfer("write", offset=0, data=base64.b64encode(payload).decode())
                listing = workspace.request(dict(op="list", path=folder))
                self.assertEqual([entry["name"] for entry in listing["entries"]], [visible])
                found = workspace.request(dict(op="findFiles", query=folder + "/.nsh-upload-"))
                self.assertEqual(found["paths"], [folder + "/" + visible])
                hits = workspace.request(dict(op="search", query="payload-in-progress"))
                self.assertEqual(hits["matches"], [])
                self.assertEqual(agent["git_status"](workspace.root), before)
                transfer("finish")
                self.assertEqual((directory / "final").read_bytes(), payload)
                self.assertNotEqual(agent["git_status"](workspace.root)["fingerprint"],
                                    before["fingerprint"])
                (directory / "final").unlink()
                with mock.patch.object(os, "O_TMPFILE", flags, create=True):
                    transfer("upload", path=folder + "/cancel", size=10)
                transfer("cancel")
                self.assertEqual(list(directory.iterdir()), [directory / visible])

    def test_transfer_blocks_escape_and_concurrent_edits(self):
        self.open()
        (self.root / "link").symlink_to(self.home)
        for path in ("../outside", "link/file", "/tmp/path"):
            self.assertFalse(self.send("transfer", token="t", action="upload", path=path, size=0)["ok"])
        self.call("transfer", token="t", action="upload", path="f", size=0)
        (self.root / "f").write_bytes(b"just created")
        self.fails("transfer", "already-exists", token="t", action="finish")
        self.assertEqual((self.root / "f").read_bytes(), b"just created")
        self.call("transfer", token="t", action="download", path="f")
        self.call("transfer", token="t", action="read", offset=0)
        (self.root / "f").write_bytes(b"different")
        self.fails("transfer", "conflict", token="t", action="finish")
        self.assertFalse(list(self.root.glob(".nsh-upload-*")))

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
        self.assertFalse(result["writable"])
        self.fails("gitCommit", "git-root", expected=result["fingerprint"], message="outside")

    def fixture_git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              check=True).stdout.decode().strip()

    def init_repo(self):
        self.open()
        self.fixture_git("init", "-q")
        self.fixture_git("symbolic-ref", "HEAD", "refs/heads/topic")
        self.fixture_git("config", "user.name", "Fixture")
        self.fixture_git("config", "user.email", "fixture@example.invalid")

    def git_action(self, op, **kwargs):
        return self.call(op, expected=self.call("git")["fingerprint"], **kwargs)

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_git_stage_restore_and_commit(self):
        self.init_repo()
        path = "-new [ab] *.txt"
        tracked = self.root / path
        tracked.write_text("first\n")
        self.git_action("gitStage", path=path, stage=True)
        initial = self.call("git")["changes"][0]
        self.assertTrue(initial["staged"])
        self.assertFalse(initial["unstaged"])
        self.git_action("gitStage", path=path, stage=False)
        self.assertFalse(self.call("git")["changes"][0]["staged"])
        self.assertEqual(tracked.read_text(), "first\n")
        self.git_action("gitStage", path=path, stage=True)
        self.git_action("gitCommit", message="initial")
        tracked.write_text("staged \U0001f344\n")
        self.git_action("gitStage", path=path, stage=True)
        tracked.write_text("working\n")
        mixed = self.call("git")["changes"][0]
        self.assertTrue(mixed["staged"] and mixed["unstaged"] and mixed["discardable"])
        self.assertNotIn("working", self.call("diff", path=path, scope="staged")["text"])
        self.assertNotIn("first", self.call("diff", path=path, scope="unstaged")["text"])
        expected = self.call("git")["fingerprint"]
        self.fails("gitDiscard", "request", path=path, expected=expected)
        self.fails("gitCommit", "git-message", message=" ", expected=expected)
        tracked.write_text("changed during confirmation\n")
        self.fails("gitDiscard", "conflict", path=path, expected=expected, confirmed=True)
        self.assertEqual(tracked.read_text(), "changed during confirmation\n")
        self.git_action("gitDiscard", path=path, confirmed=True)
        self.assertEqual(tracked.read_text(), "staged \U0001f344\n")
        tracked.write_text("keep working\n")
        self.fixture_git("config", "core.hooksPath", ".git/hooks")
        hook = self.root / ".git/hooks/pre-commit"
        hook.write_text("#!/bin/sh\ntouch marker\nexit 1\n")
        hook.chmod(0o700)
        result = self.git_action("gitCommit", message="-m; touch marker")
        self.assertEqual(result["hash"], self.fixture_git("rev-parse", "HEAD"))
        self.assertEqual(self.fixture_git("log", "-1", "--format=%s"), "-m; touch marker")
        self.assertEqual(self.fixture_git("show", "HEAD:" + path), "staged \U0001f344")
        self.assertFalse((self.root / "marker").exists())
        self.assertEqual(tracked.read_text(), "keep working\n")
        tracked.unlink()
        self.git_action("gitDiscard", path=path, confirmed=True)
        self.assertEqual(tracked.read_text(), "staged \U0001f344\n")
        self.assertEqual(self.call("git")["changes"], [])

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_git_paths_and_untracked_replacements(self):
        self.init_repo()
        (self.root / "file").write_text("original\n")
        self.git_action("gitStage", path="file", stage=True)
        self.git_action("gitCommit", message="initial")
        self.fixture_git("rm", "-q", "file")
        (self.root / "file").write_text("replacement\n")
        (self.root / "folder").mkdir()
        (self.root / "folder/new").write_text("untracked")
        (self.root / "link").symlink_to(self.home)
        state = self.call("git")
        changes = [item for item in state["changes"] if item["path"] == "file"]
        self.assertEqual(len(changes), 1)
        self.assertTrue(changes[0]["staged"] and changes[0]["unstaged"])
        self.assertIn("+replacement", self.call("diff", path="file", scope="unstaged")["text"])
        for path in ("file", "folder/new"):
            self.fails("gitDiscard", "request", expected=state["fingerprint"],
                       path=path, confirmed=True)
        for path in ("folder", "link", "../file", "*", ".", ".git/config", "/file"):
            self.fails("gitStage", "invalid-path", expected=state["fingerprint"],
                       path=path, stage=True)
        self.assertEqual((self.root / "file").read_text(), "replacement\n")
        self.assertTrue((self.root / "folder/new").exists())
        self.git_action("gitStage", path="file", stage=False)
        self.assertEqual(self.fixture_git("diff", "--cached", "--name-only"), "")

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_git_push_pins_one_branch_and_never_forces(self):
        self.init_repo()
        bare = str(self.home / "fixture.git")
        self.fixture_git("init", "-q", "--bare", bare)
        self.fixture_git("remote", "add", "origin", bare)
        (self.root / "a").write_text("first")
        self.git_action("gitStage", path="a", stage=True)
        first = self.git_action("gitCommit", message="first")["hash"]
        self.fixture_git("branch", "unrelated")
        self.fixture_git("tag", "-m", "tag", "unrelated-tag")
        self.fixture_git("config", "push.followTags", "true")
        self.fixture_git("config", "remote.origin.push", "+refs/heads/*:refs/heads/*")
        state = self.call("git")
        self.assertNotIn(bare, json.dumps(state))
        self.assertEqual(state["push"], {"remote": "origin", "branch": "topic"})
        self.fails("gitPush", "git-push-target", expected=state["fingerprint"],
                   target={"remote": "origin", "branch": "unrelated"})
        self.assertEqual(self.fixture_git("--git-dir", bare, "for-each-ref"), "")
        self.git_action("gitPush", target=state["push"])
        self.assertEqual(self.fixture_git("--git-dir", bare, "for-each-ref", "--format=%(refname)"),
                         "refs/heads/topic")
        (self.root / "a").write_text("second")
        self.git_action("gitStage", path="a", stage=True)
        second = self.git_action("gitCommit", message="second")["hash"]
        self.fails("gitPush", "conflict", expected=state["fingerprint"], target=state["push"])
        self.git_action("gitPush", target=state["push"])
        self.fixture_git("reset", "--soft", first)
        self.fails("gitPush", "git", expected=self.call("git")["fingerprint"], target=state["push"])
        self.assertEqual(self.fixture_git("--git-dir", bare, "rev-parse", "topic"), second)

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_git_refuses_stale_index_and_changed_push_destination(self):
        self.init_repo()
        (self.root / "new").write_text("reviewed")
        self.git_action("gitStage", path="new", stage=True)
        expected = self.call("git")["fingerprint"]
        (self.root / "new").write_text("updated")
        self.fixture_git("add", "new")
        self.fails("gitCommit", "conflict", expected=expected, message="out of date")
        self.fixture_git("config", "--unset", "user.name")
        self.fails("gitCommit", "git-identity", expected=self.call("git")["fingerprint"],
                   message="missing author")
        self.fixture_git("config", "--global", "user.name", "Temporary user")
        self.git_action("gitCommit", message="updated")
        self.assertEqual(self.fixture_git("log", "-1", "--format=%an"), "Temporary user")
        self.fixture_git("remote", "add", "other", str(self.home / "one.git"))
        self.fixture_git("config", "branch.topic.remote", "other")
        self.fixture_git("config", "branch.topic.merge", "refs/heads/qa/topic")
        old = self.call("git")
        self.assertEqual(old["push"], {"remote": "other", "branch": "qa/topic"})
        self.fixture_git("remote", "set-url", "--push", "other", str(self.home / "two.git"))
        self.fails("gitPush", "conflict", expected=old["fingerprint"], target=old["push"])
        self.fixture_git("checkout", "-q", "--detach")
        self.assertIsNone(self.call("git")["push"])

    @unittest.skipUnless(shutil.which("git"), "Git required for this test")
    def test_git_never_bypasses_filters_or_signing(self):
        self.init_repo()
        (self.root / "asset").write_text("pointer")
        self.git_action("gitStage", path="asset", stage=True)
        self.fixture_git("config", "--global", "commit.gpgSign", "true")
        self.fails("gitCommit", "git-signing", expected=self.call("git")["fingerprint"],
                   message="must be signed")
        self.fixture_git("config", "commit.gpgSign", "false")
        self.git_action("gitCommit", message="unsigned is allowed")
        (self.root / ".gitattributes").write_text("asset filter=lfs\n")
        (self.root / "asset").write_text("file contents")
        self.fixture_git("config", "filter.lfs.clean", "touch marker")
        self.fixture_git("config", "filter.lfs.smudge", "touch marker")
        self.fixture_git("config", "filter.lfs.required", "true")
        expected = self.call("git")["fingerprint"]
        self.fails("gitStage", "git-filter", path="asset", stage=True, expected=expected)
        self.fails("gitDiscard", "git-filter", path="asset", confirmed=True, expected=expected)
        self.assertEqual((self.root / "asset").read_text(), "file contents")
        self.assertFalse((self.root / "marker").exists())
        self.fixture_git("remote", "add", "origin", str(self.home / "bare.git"))
        self.fixture_git("config", "push.gpgSign", "if-asked")
        status = self.call("git")
        self.fails("gitPush", "git-signing", expected=status["fingerprint"], target=status["push"])
        self.fixture_git("config", "--unset", "push.gpgSign")
        self.fixture_git("config", "core.hooksPath", "local-hooks")
        hooks = self.root / "local-hooks"
        hooks.mkdir()
        push_hook = hooks / "pre-push"
        push_hook.write_text("#!/bin/sh\ntouch marker\n")
        push_hook.chmod(0o700)
        status = self.call("git")
        self.fails("gitPush", "git-push-hook", expected=status["fingerprint"], target=status["push"])
        self.assertFalse((self.root / "marker").exists())

    def test_git_push_timeout_and_disabled_prompts(self):
        agent = runpy.run_path(str(Path(__file__).with_name("agent.py")))
        # Isolate PATH to an inert stand-in, never a network transport.
        fake = self.home / "git"
        fake.write_text(
            '#!/bin/sh\n'
            'test "$GIT_TERMINAL_PROMPT" = 0 && test "$SSH_ASKPASS_REQUIRE" = never || exit 1\n'
            'case "$GIT_SSH_COMMAND" in *BatchMode=yes*) ;; *) exit 1 ;; esac\n'
            'exec /bin/sleep 10\n'
        )
        fake.chmod(0o700)
        started = time.monotonic()
        with mock.patch.dict(os.environ, {"HOME": str(self.home), "PATH": str(self.home)}, clear=True):
            with self.assertRaisesRegex(agent["Error"], "git-timeout:"):
                agent["git"]("push", timeout=.2)
        self.assertLess(time.monotonic() - started, 3)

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
