import { expect, test } from "bun:test";
import { deleteRequest, foreignGroups, importRequest } from "../../apps/tui/pages/session-foreign";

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

test("delete requires the same inactive local row and an explicit shell grant", () => {
  const row = { id: "1", title: "title", updatedAt: 1, cwd: null, state: "idle", archived: false, heldByPid: null, backend: "shell" } as const;
  const grant = { owner: "shell", canDelete: true };
  expect(deleteRequest(row, row, null, grant)).toEqual({ owner: "shell", sessionIds: ["1"] });
  const acp = { ...row, backend: "acp:agent" };
  expect(deleteRequest(acp, acp, null, grant)).toBeTruthy();
  for (const fields of [{ backend: "dsh" }, { backend: "unknown" }, { state: "running" }, { archived: true }, { heldByPid: 123 }] as const) {
    const bad = { ...row, ...fields };
    expect(deleteRequest(bad, bad, null, grant)).toBeNull();
  }
  for (const changed of [undefined, acp, { ...row, updatedAt: 2 }, { ...row, id: "2" }, { ...row, title: "new" }]) {
    expect(deleteRequest(row, changed, null, grant)).toBeNull();
  }
  expect(deleteRequest(row, row, row.id, grant)).toBeNull();
  for (const denied of [null, { ...grant, canDelete: false }, { ...grant, owner: "host" }]) {
    expect(deleteRequest(row, row, null, denied)).toBeNull();
  }
});
