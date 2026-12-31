import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { apply, remoteHandler } from "./ops.mjs";

const execFileAsync = promisify(execFile);

test("bind restores only the verified workspace's execution host before a turn", async () => {
  const projects = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-projects-"));
  try {
    const project = "a".repeat(64);
    const binding = "b".repeat(32);
    const dir = path.join(await fs.realpath(projects), project);
    await fs.mkdir(dir);
    const root = "/srv/app";
    const session = { id: "s", header: { cwd: dir } };
    const agent = { session };
    let cwd = dir;
    let route, allowed, selected, hosts;
    let changes = 0;
    const ctx = {
      effect: setup => setup(),
      connection: { fetch: { register: value => { route = value; } } },
      execHosts: { handle: id => id, list: () => hosts, define: () => () => assert.fail("worker called") },
      typert: { lookups: { get: key => {
        assert.equal(key, "agent");
        return { resolve: async id => { assert.equal(id, session.id); return agent; } };
      } } },
      workingDirectory: { get: () => cwd },
      execHostPolicy: {
        localAlias: "local",
        currentHost: () => selected,
        allowedHosts: () => allowed,
        setAllowedHosts: (_, list) => { allowed = list; },
        setCurrentHost: async (target, host) => {
          assert.equal(target, agent);
          assert.deepEqual(allowed, [host]);
          selected = host;
          changes++;
        },
      },
    };
    apply(ctx, { projects });
    for (const handle of ["ssh-dev", "nsh-docker:container", "nsh-wsl:Ubuntu"]) {
      const target = { kind: "exec-host", id: handle, cwd: root };
      const bind = async () => {
        const response = await route.fetch(new Request("http://localhost" + route.path, {
          method: "POST", body: JSON.stringify({ op: "bind", handle, root, params: { binding, sessionId: "s" } }),
        }));
        return response.json();
      };
      hosts = [{ handle }];
      selected = { kind: "local" };
      allowed = [selected];
      changes = 0;
      assert.equal((await bind()).ok, false);
      await fs.writeFile(path.join(projects, binding + ".json"), JSON.stringify({ project, handle, alternate: "nsh-mux-old", cwd: root }));
      session.header.cwd = projects;
      assert.equal((await bind()).ok, false);
      session.header.cwd = dir;
      cwd = projects;
      assert.equal((await bind()).ok, false);
      cwd = dir;
      hosts = [];
      assert.equal((await bind()).ok, false);
      hosts = [{ handle }];
      assert.equal(changes, 0);
      assert.deepEqual(await bind(), { ok: true, value: target });
      assert.deepEqual(await bind(), { ok: true, value: target });
      assert.equal(changes, 1);
      selected = { ...target, id: "another" };
      assert.equal((await bind()).ok, false);
      selected = { ...target, cwd: "/other" };
      assert.equal((await bind()).ok, false);
      assert.equal(changes, 1);
      selected = { ...target, id: "nsh-mux-old" };
      assert.deepEqual(await bind(), { ok: true, value: target });
      assert.equal(changes, 2);
    }
  } finally {
    await fs.rm(projects, { recursive: true, force: true });
  }
});

test("registers the authenticated workspace route with DSH 0.4 result validation", async () => {
  let route;
  apply({
    effect: setup => setup(),
    connection: { fetch: { register: value => { route = value; } } },
    execHosts: {
      handle: id => id,
      capabilities: async () => ({ home: os.homedir() }),
      define(fn, { result }) {
        assert.equal(result.safeParse(null).success, false);
        return async (_, args) => {
          const parsed = result.safeParse(await fn(args, localHost(os.homedir())));
          assert.equal(parsed.success, true);
          return parsed.data;
        };
      },
    },
  });
  assert.equal(route.path, "/api/nsh-exec-host/call");
  const reply = await route.fetch(new Request("http://localhost" + route.path, {
    method: "POST", body: JSON.stringify({ handle: "test", op: "info", params: { path: "~" } }),
  }));
  const body = await reply.json();
  assert.equal(body.value.root, await fs.realpath(os.homedir()));
});

function localHost(cwd) {
  return {
    fs,
    path,
    cwd,
    platform: process.platform,
    ripgrep: undefined,
    async exec(argv, options = {}) {
      try {
        const { stdout, stderr } = await execFileAsync(argv[0], argv.slice(1), {
          cwd: options.cwd,
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
        });
        return {
          exitCode: 0,
          signal: null,
          stdout,
          stderr,
          stdoutTruncated: false,
          stderrTruncated: false,
        };
      } catch (err) {
        return {
          exitCode: typeof err.code === "number" ? err.code : 1,
          signal: err.signal ?? null,
          stdout: err.stdout ?? "",
          stderr: err.stderr ?? "",
          stdoutTruncated: false,
          stderrTruncated: false,
        };
      }
    },
  };
}

test("remoteHandler supports info, list, versioned read/write, mkdir, rename, delete, search and findFiles", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-exec-host-ops-"));
  const host = localHost(dir);
  try {
    const info = await remoteHandler(
      { op: "info", root: "", params: { path: dir, home: dir } },
      host,
    );
    assert.equal(info.root, await fs.realpath(dir));

    await remoteHandler({ op: "mkdir", root: dir, params: { path: "src" } }, host);
    await assert.rejects(
      () => remoteHandler({ op: "mkdir", root: dir, params: { path: "src" } }, host),
      /already-exists/,
    );

    const created = await remoteHandler(
      {
        op: "write",
        root: dir,
        params: { path: "src/hello.txt", text: "print(42)\n", version: null },
      },
      host,
    );
    assert.ok(created.version);
    await assert.rejects(
      () =>
        remoteHandler(
          { op: "write", root: dir, params: { path: "src/hello.txt", text: "x", version: null } },
          host,
        ),
      /already-exists/,
    );

    const read = await remoteHandler(
      { op: "read", root: dir, params: { path: "src/hello.txt" } },
      host,
    );
    assert.equal(read.text, "print(42)\n");
    assert.equal(read.version, created.version);

    await assert.rejects(
      () =>
        remoteHandler(
          {
            op: "write",
            root: dir,
            params: { path: "src/hello.txt", text: "new", version: "wrong" },
          },
          host,
        ),
      /conflict/,
    );
    const updated = await remoteHandler(
      {
        op: "write",
        root: dir,
        params: { path: "src/hello.txt", text: "print(43)\n", version: read.version },
      },
      host,
    );
    assert.notEqual(updated.version, read.version);

    const listed = await remoteHandler({ op: "list", root: dir, params: { path: "" } }, host);
    assert.deepEqual(
      listed.entries.map((e) => [e.name, e.kind]),
      [["src", "dir"]],
    );

    const found = await remoteHandler(
      { op: "findFiles", root: dir, params: { query: "hel" } },
      host,
    );
    assert.deepEqual(found.paths, ["src/hello.txt"]);

    const searched = await remoteHandler(
      { op: "search", root: dir, params: { query: "43" } },
      host,
    );
    assert.equal(searched.matches.length, 1);
    assert.equal(searched.matches[0].path, "src/hello.txt");
    assert.equal(searched.matches[0].line, 1);

    await remoteHandler(
      { op: "rename", root: dir, params: { path: "src/hello.txt", to: "src/moved.txt" } },
      host,
    );
    await assert.rejects(
      () => remoteHandler({ op: "read", root: dir, params: { path: "../escape" } }, host),
      /invalid-path/,
    );

    await assert.rejects(
      () => remoteHandler({ op: "delete", root: dir, params: { path: "src" } }, host),
      /not-empty/,
    );
    await remoteHandler(
      { op: "delete", root: dir, params: { path: "src/moved.txt", version: updated.version } },
      host,
    );
    await remoteHandler({ op: "delete", root: dir, params: { path: "src" } }, host);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("remoteHandler git and diff report status and untracked/modified patches", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-exec-host-git-"));
  const host = localHost(dir);
  try {
    const notRepo = await remoteHandler({ op: "git", root: dir, params: {} }, host);
    assert.equal(notRepo.isRepo, false);

    await host.exec(["git", "init"], { cwd: dir });
    await host.exec(["git", "config", "user.email", "test@example.com"], { cwd: dir });
    await host.exec(["git", "config", "user.name", "Test"], { cwd: dir });
    await fs.writeFile(path.join(dir, "a.txt"), "one\n", "utf8");
    await host.exec(["git", "add", "a.txt"], { cwd: dir });
    await host.exec(["git", "commit", "-m", "init"], { cwd: dir });
    await fs.writeFile(path.join(dir, "a.txt"), "two\n", "utf8");
    await fs.writeFile(path.join(dir, "b.txt"), "new\n", "utf8");

    const status = await remoteHandler({ op: "git", root: dir, params: {} }, host);
    assert.equal(status.isRepo, true);
    assert.ok(status.changes.some((c) => c.path === "a.txt" && c.status === " M"));
    assert.ok(status.changes.some((c) => c.path === "b.txt"));

    const diffA = await remoteHandler({ op: "diff", root: dir, params: { path: "a.txt" } }, host);
    assert.ok(diffA.text.includes("-one") && diffA.text.includes("+two"));

    const diffB = await remoteHandler({ op: "diff", root: dir, params: { path: "b.txt" } }, host);
    assert.ok(diffB.text.includes("+new"));
    assert.equal(diffB.stagedLength, 0);
    assert.match(diffB.text, /@@ -0,0 \+1 @@/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("remote Git separates the index, working tree and recreated deletions under a subfolder", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nsh-exec-host-review-"));
  const host = localHost(dir);
  const root = path.join(dir, "src");
  const git = async (...args) => {
    const result = await host.exec(["git", ...args], { cwd: dir });
    assert.equal(result.exitCode, 0, result.stderr);
  };
  const diff = (path, scope) => remoteHandler({ op: "diff", root, params: { path, scope } }, host);
  try {
    await git("init");
    await fs.mkdir(root);
    const write = (name, text) => fs.writeFile(path.join(root, name), text + "\n");
    await write("one[1]", "original");
    await write("gone", "remove");
    await git("add", "src");
    const initial = await diff("gone", "staged");
    assert.match(initial.text, /\+remove/);
    assert.equal(initial.stagedLength, initial.text.length);
    await git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "init");
    await write("one[1]", "暂存 🎒");
    await git("add", "src");
    await git("rm", "src/gone");
    await write("one[1]", "working");
    await write("one1", "do not show");
    await fs.writeFile(path.join(dir, "outside"), "other");
    const status = await remoteHandler({ op: "git", root }, host);
    assert.equal(status.scoped, true);
    assert.deepEqual(status.changes, [
      { path: "gone", status: "D " },
      { path: "one[1]", status: "MM" },
      { path: "one1", status: "??" },
    ]);
    const both = await diff("one[1]");
    const index = await diff("one[1]", "staged");
    const working = await diff("one[1]", "unstaged");
    assert.equal(both.text.slice(0, both.stagedLength), index.text);
    assert.equal(both.text.slice(both.stagedLength), working.text);
    assert.match(index.text, /-original\r?\n\+暂存 🎒/);
    assert.match(working.text, /-暂存 🎒\r?\n\+working/);
    assert.doesNotMatch(both.text, /do not show/);
    const removed = await diff("gone");
    assert.match(removed.text, /-remove/);
    assert.equal(removed.stagedLength, removed.text.length);
    await write("gone", "replacement");
    const replaced = await diff("gone");
    assert.equal(replaced.text.slice(0, replaced.stagedLength), removed.text);
    assert.match(replaced.text.slice(replaced.stagedLength), /\+replacement/);
    await assert.rejects(() => diff("one[1]", "invalid"), /invalid scope/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
