import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { remoteHandler } from "./ops.mjs";

const execFileAsync = promisify(execFile);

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
    assert.ok(status.changes.some((c) => c.path === "a.txt"));
    assert.ok(status.changes.some((c) => c.path === "b.txt"));

    const diffA = await remoteHandler({ op: "diff", root: dir, params: { path: "a.txt" } }, host);
    assert.ok(diffA.text.includes("-one") && diffA.text.includes("+two"));

    const diffB = await remoteHandler({ op: "diff", root: dir, params: { path: "b.txt" } }, host);
    assert.ok(diffB.text.includes("+new"));

    // Stage, commit, discard and transfer operations (PR #5)
    await remoteHandler(
      { op: "gitStage", root: dir, params: { path: "a.txt", stage: true, expected: status.fingerprint } },
      host,
    );
    const staged = await remoteHandler({ op: "git", root: dir, params: {} }, host);
    assert.equal(staged.changes.find((c) => c.path === "a.txt")?.staged, true);
    const commit = await remoteHandler(
      { op: "gitCommit", root: dir, params: { message: "update a", expected: staged.fingerprint } },
      host,
    );
    assert.ok(commit.hash);

    const afterCommit = await remoteHandler({ op: "git", root: dir, params: {} }, host);
    await remoteHandler(
      { op: "gitDiscard", root: dir, params: { path: "b.txt", expected: afterCommit.fingerprint, confirmed: true } },
      host,
    );
    const clean = await remoteHandler({ op: "git", root: dir, params: {} }, host);
    assert.equal(clean.changes.length, 0);

    // Binary transfer upload + download roundtrip
    const payload = Buffer.from([0, 1, 2, 255, 42]);
    await remoteHandler({ op: "transfer", root: dir, params: { action: "upload", path: "bin.dat", token: "tok1" } }, host);
    await remoteHandler({ op: "transfer", root: dir, params: { action: "write", path: "bin.dat", token: "tok1", offset: 0, data: payload.toString("base64") } }, host);
    await remoteHandler({ op: "transfer", root: dir, params: { action: "finish", mode: "upload", path: "bin.dat", token: "tok1" } }, host);
    const dl = await remoteHandler({ op: "transfer", root: dir, params: { action: "download", path: "bin.dat", token: "tok2" } }, host);
    assert.equal(dl.size, payload.length);
    const chunk = await remoteHandler({ op: "transfer", root: dir, params: { action: "read", path: "bin.dat", token: "tok2", offset: 0, chunk: 1024 } }, host);
    assert.deepEqual(Buffer.from(chunk.data, "base64"), payload);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
