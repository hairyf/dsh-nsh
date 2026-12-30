import { expect, open, test } from "nsh/test";

// Exercise the same simulated DSH data as the desktop, in NSH's in-memory terminal.
const fixture = "../app/tests/workspace-import.fixture.tsx";
const confirm = "id:import-confirm";

test("terminal: workspace import confirms a project with all of its history", async () => {
  const app = await open(fixture, { width: 80 * 8, height: 30 * 16 });
  await app.waitFor("id:import-workspace-0");
  expect(app.enabled(confirm)).toBe(false);
  await app.keyboard.press("space");
  expect(app.enabled(confirm)).toBe(true);
  expect(app.texts()).toContain("1 个工作区，2 个会话");
  await app.keyboard.press("enter");
  await app.waitFor("id:import-result");
  expect(JSON.parse(app.texts("id:import-result").join(""))).toEqual([
    { token: "p", confirmed: true, selected: [0] },
  ]);
});

test("terminal: workspace import skips missing folders and Escape cancels", async () => {
  const app = await open(fixture, { width: 52 * 8, height: 22 * 16 });
  await app.waitFor("id:import-workspace-2");
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.keyboard.press("space");
  expect(app.enabled(confirm)).toBe(false);
  await app.keyboard.press("up");
  await app.keyboard.press("space");
  expect(app.enabled(confirm)).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor("id:import-result");
  expect(app.texts("id:import-result")).toEqual(["[]"]);
});
