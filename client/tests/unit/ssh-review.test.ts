import { expect, test } from "bun:test";
import { remoteDiff, remoteStatus } from "../../app/features/review/remote";
import type { GitChange, Remote } from "../../app/features/ssh-workspace/rpc";

function host(changes: GitChange[], patch = "", stagedLength?: number, scoped = true) {
  return {
    root: "/repo",
    async call(op: string) {
      if (op === "git") return { branch: "main", isRepo: true, changes, scoped, truncated: false };
      if (op === "diff") return { text: patch, stagedLength, truncated: false };
      throw Error("Unexpected write");
    },
  } as unknown as Remote;
}
const t = (zh: string) => zh;

test("SSH Git scopes retain each side, untracked files and both orders of deletion plus recreation", async () => {
  const remote = host([
    { path: "index", status: "M " },
    { path: "working", status: " M" },
    { path: "mixed", status: "AM" },
    { path: "gone", status: "D " },
    { path: "one", status: "D " },
    { path: "one", status: "??" },
    { path: "two", status: "??" },
    { path: "two", status: "D " },
    { path: "new", status: "??" },
    { path: "conflict", status: "UU" },
  ]);
  const all = await remoteStatus(remote);
  expect(all.files.map((f) => f.status)).toEqual(["M ", " M", "AM", "D ", "D?", "D?", "??", "UU"]);
  expect((await remoteStatus(remote, "staged")).files.map((f) => f.path)).toEqual([
    "index",
    "mixed",
    "gone",
    "one",
    "two",
  ]);
  expect((await remoteStatus(remote, "unstaged")).files.map((f) => f.path)).toEqual([
    "working",
    "mixed",
    "one",
    "two",
    "new",
  ]);
});

test("Remote diff follows the server's boundary even across extra Git headers and Unicode", async () => {
  const index =
    "diff --git a/x b/x\n@@ -1 +1 @@\n-old\n+🎒\ndiff --git a/x b/x\n--- a/x\n+++ b/x\n";
  const worktree = "diff --git a/x b/x\n@@ -1 +1 @@\n-🎒\n+working\n";
  const changes = [{ path: "x", status: "MM" }];
  const remote = host(changes, index + worktree, index.length);
  const [file] = (await remoteStatus(remote)).files;
  const result = await remoteDiff(remote, file, t);
  expect(result.parts?.map((p) => [p.patchScope, p.patch, p.added, p.removed])).toEqual([
    ["staged", index, 1, 1],
    ["unstaged", worktree, 1, 1],
  ]);
  const [staged] = (await remoteStatus(remote, "staged")).files;
  const single = await remoteDiff(host(changes, index, index.length), staged, t);
  expect(single.patchScope).toBe("staged");
  expect(single.parts).toBeUndefined();
  expect((await remoteDiff(remote, staged, t)).problem).toBeTruthy();
  expect((await remoteDiff(host(changes, index), file, t)).problem).toBeTruthy();
});

test("Legacy SSH hosts never label an ambiguous patch", async () => {
  const text = "diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/x b/x\n";
  const remote = host([{ path: "x", status: "M" }], text, undefined, false);
  const [file] = (await remoteStatus(remote)).files;
  const result = await remoteDiff(remote, file, t);
  expect(result.patch).toBe(text);
  expect(result.patchScope).toBeUndefined();
  expect(result.parts).toBeUndefined();
  expect(result.staged || result.unstaged).toBe(false);
});
