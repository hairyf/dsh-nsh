import { expect, test } from "bun:test";
import {
  basename,
  childPath,
  dirname,
  dirty,
  document,
  inside,
  keepDrafts,
  pendingSave,
  relocated,
  remoteText,
  saved,
  tabId,
  takeDrafts,
} from "../../app/features/ssh-workspace/buffers";

const src = document("src/index.ts", { text: "one\n", version: "v1" });
const draft = { ...src, text: "二\n" };
const host = { endpoint: "dev@ci:22", hostname: "build", user: "dev", root: "/src" };

test("remote file names are relative to the selected folder and preserve Unicode and spaces", () => {
  expect(childPath("", "例子.txt")).toBe("例子.txt");
  expect(childPath("src", "job 1.ts ")).toBe("src/job 1.ts ");
  for (const name of ["", " ", ".", "..", "src/file", "/etc", "..\\file", "a\nb", "\0"]) {
    expect(childPath("src", name)).toBeNull();
  }
  expect(dirname("file")).toBe("");
  expect(dirname(src.path)).toBe("src");
  expect(basename(src.path)).toBe("index.ts");
  expect(inside("src-2/new", "src")).toBe(false);
});

test("the response from saving a snapshot leaves later edits dirty", () => {
  const next = { ...draft, text: "三\n" };
  const readOnly = document(src.path, { text: "old", version: "v1" }, "server");
  const result = saved([next, readOnly], draft, "v2");
  expect(result[0]).toEqual({ ...next, version: "v2", original: "二\n" });
  expect(dirty(result[0])).toBe(true);
  expect(result[1]).toBe(readOnly);
  expect(saved(result, draft, "v3")).toEqual(result);
  expect(dirty(saved([draft], draft, "v2")[0])).toBe(false);
});

test("an undo before a save is confirmed survives a reconnect, including a saved empty file", () => {
  const sent = { ...src, text: "" };
  const pending = pendingSave([src], sent, sent.text);
  expect(dirty(pending[0])).toBe(true);
  keepDrafts(host, pending);
  const restored = takeDrafts(host);
  expect(restored).toEqual(pending);
  expect(restored[0].unconfirmed).toBe("");
  expect(dirty(pendingSave(restored, sent, undefined)[0])).toBe(false);
  const confirmed = saved(restored, sent, "v2")[0];
  expect(confirmed.unconfirmed).toBeUndefined();
  expect(confirmed.text).toBe(src.text);
  expect(dirty(confirmed)).toBe(true);
});

test("an edit in the LF-normalized editor retains the remote line endings and UTF-8 text", () => {
  for (const newline of ["\r\n", "\r", "\n"]) {
    const file = document("a", { text: "源" + newline + "文", version: "0" });
    expect(file.text).toBe("源\n文");
    expect(dirty(file)).toBe(false);
    expect(remoteText({ ...file, text: file.text + "\n文" })).toBe(
      ["源", "文", "文"].join(newline),
    );
  }
  const mixed = document("b", { text: "a\r\nb\nc", version: "1" });
  expect(remoteText({ ...mixed, text: "A\nb\nc" })).toBe("A\r\nb\nc");
});

test("renaming a directory preserves its files, drops stale diff views, and matches path boundaries", () => {
  const samePrefix = { ...src, path: "src-2/other" };
  const diff = document(src.path, { text: "+one\n" }, "diff");
  expect(tabId(diff)).not.toBe(tabId(src));
  expect(relocated([src, samePrefix, diff], "src", "lib")).toEqual([
    { ...src, path: "lib/index.ts" },
    samePrefix,
  ]);
  expect(relocated([src, samePrefix, diff], "src", null)).toEqual([samePrefix]);
});

test("only unsaved drafts return to the same endpoint, hostname, user and root on reconnect", () => {
  keepDrafts(host, [
    draft,
    { ...src, path: "other" },
    document(src.path, { text: "+two" }, "diff"),
  ]);
  for (const change of [
    { endpoint: "dev@ci:2222" },
    { hostname: "other" },
    { user: "admin" },
    { root: "/tmp" },
  ]) {
    expect(takeDrafts({ ...host, ...change })).toEqual([]);
  }
  expect(takeDrafts(host)).toEqual([draft]);
  expect(takeDrafts(host)).toEqual([]);
  keepDrafts(host, [draft]);
  keepDrafts(host, [src]);
  expect(takeDrafts(host)).toEqual([]);
});
