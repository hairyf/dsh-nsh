import { expect, test } from "bun:test";
import { mergeText } from "../../app/features/ssh-workspace/merge";

test("three-way merge combines edits on adjacent lines, additions and deletions", () => {
  const base = "a\nb\nc\nd\ne\n";
  const draft = "A\nb\nd\ne\n";
  const server = "a\nB\nc\nd\ne\n尾\n";
  for (const [a, b] of [
    [draft, server],
    [server, draft],
  ]) {
    const merge = mergeText(base, a, b);
    expect(merge.conflicts).toEqual([]);
    expect(merge.resolve([])).toBe("A\nB\nd\ne\n尾\n");
  }
  expect(mergeText("a\nb", "A\nb", "a\nb\n").resolve([])).toBe("A\nb\n");
  expect(mergeText("a\nb", "a\nB", "a\ninsert\nb").resolve([])).toBe("a\ninsert\nB");
  expect(mergeText("a\nb", "a\nadd\nb", "a\nadd\nb").resolve([])).toBe("a\nadd\nb");
});

test("one decision per overlapping block, including same-position insertions and deletions", () => {
  const pair = mergeText("a\nb\nc", "a\nx\nb", "a\ny\nb\nC");
  expect(pair.conflicts).toEqual([
    { line: 2, draft: ["x"], server: ["y"] },
    { line: 3, draft: [], server: ["C"] },
  ]);
  expect(pair.resolve(["draft"])).toBeNull();
  expect(pair.resolve(["draft", "server"])).toBe("a\nx\nb\nC");
  expect(pair.resolve(["server", "draft"])).toBe("a\ny\nb");
});

test("partial overlaps preserve independent adjacent replacements whichever side wins", () => {
  const merge = mergeText("a\nb\nc", "A\nlocal\nc", "a\nremote\nC");
  expect(merge.conflicts).toEqual([{ line: 2, draft: ["local"], server: ["remote"] }]);
  expect(merge.resolve(["draft"])).toBe("A\nlocal\nC");
  expect(merge.resolve(["server"])).toBe("A\nremote\nC");
});

test("a range spanning several edits asks about its entire overlap", () => {
  const merge = mergeText("a\nb\nc\nd\ne", "a\nB\nc\nD\ne", "a\nnew\ne");
  expect(merge.conflicts).toEqual([{ line: 2, draft: ["B", "c", "D"], server: ["new"] }]);
  expect(merge.resolve(["draft"])).toBe("a\nB\nc\nD\ne");
  expect(merge.resolve(["server"])).toBe("a\nnew\ne");
});

test("empty files, repeated lines and a missing final newline round trip", () => {
  const samples = ["", "\n", "x\n", "x", "\n\n", "x\nx\ny", "y\nx\ny\n", "x\ny\nx"];
  for (const base of samples)
    for (const changed of samples) {
      expect(mergeText(base, changed, base).resolve([])).toBe(changed);
      expect(mergeText(base, changed, changed).resolve([])).toBe(changed);
    }
});

test("large rewrites fall back to an explicit choice without truncating either side", () => {
  const local = "mine\n".repeat(3000);
  const remote = "theirs\n".repeat(3000);
  const merge = mergeText("old\n".repeat(3000), local, remote);
  expect(merge.resolve([])).toBeNull();
  expect(merge.resolve(["draft"])).toBe(local);
  expect(merge.resolve(["server"])).toBe(remote);
});
