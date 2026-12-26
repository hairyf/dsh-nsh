import { expect, test } from "bun:test";
import { foreignGroups, importRequest } from "../../tui/pages/session-foreign";

const first = { key: "one", revision: "r1", title: "Hello", cwd: "C:\\Code", updatedAt: 1, present: true };
const second = { ...first, key: "two", title: "Latest", cwd: "c:/code/", updatedAt: 3 };
const other = { ...first, key: "other", cwd: "", updatedAt: 2 };

test("foreign groups normalize paths, separate unknown directories and filter across groups", () => {
  const rows = [first, other, second];
  const groups = foreignGroups(rows, "", []);
  expect(groups.map(g => g.rows.map(r => r.key))).toEqual([["two", "one"], ["other"]]);
  expect(foreignGroups(rows, "  LATE  ", [])[0]?.rows).toEqual([second]);
  expect(foreignGroups(rows, "code", [])[0]?.rows).toEqual([second, first]);
  expect(foreignGroups(rows, "missing", [])).toEqual([]);
  expect(rows).toEqual([first, other, second]);
});

test("import request sends one source-bound revision and no client path", () => {
  expect(importRequest("codex", first)).toEqual({ source: "codex", key: "one", revision: "r1", confirmed: true });
});