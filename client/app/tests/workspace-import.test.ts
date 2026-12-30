import { expect, open, test } from "nsh/test";

const fixture = "./workspace-import.fixture.tsx";
const desktop = { platform: "windows", width: 960, height: 740, reducedMotion: true } as const;
const confirm = "id:import-confirm";
const workspace = "id:import-workspace-0";

test("workspace import previews without selecting, skips missing folders and cancels cleanly", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(workspace);
  expect(app.enabled(confirm)).toBe(false);
  expect(app.enabled("id:import-workspace-1")).toBe(true);
  expect(app.enabled("id:import-workspace-2")).toBe(false);
  expect(app.layout("id:workspace-import")!.height < 360).toBe(true);
  await app.press(workspace);
  expect(app.enabled(confirm)).toBe(true);
  await app.press("id:import-cancel");
  await app.waitFor("id:import-result");
  expect(app.texts("id:import-result")).toEqual(["[]"]);
});

test("a short window keeps the confirmation controls in view", async () => {
  const app = await open(fixture, { ...desktop, width: 520, height: 300 });
  await app.waitFor(workspace);
  await app.press(workspace);
  expect(app.enabled(confirm)).toBe(true);
  expect(app.layout(confirm)!.clipped).toBe(false);
  expect(app.layout("id:import-cancel")!.clipped).toBe(false);
});

test("one selection includes the workspace and all its chats", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(workspace);
  await app.press(workspace);
  await app.press(confirm);
  await app.waitFor("id:import-result");
  expect(JSON.parse(app.texts("id:import-result").join(""))).toEqual([
    { token: "p", confirmed: true, selected: [0] },
  ]);
});

test("a narrow window can select multiple workspaces including an empty folder", async () => {
  const app = await open(fixture, { ...desktop, width: 360, height: 560, colorScheme: "dark" });
  await app.waitFor(workspace);
  await app.press(workspace);
  await app.press("id:import-workspace-1");
  expect(app.shows("text:2 个工作区，2 个会话")).toBe(true);
  expect(app.enabled(confirm)).toBe(true);
  expect(app.layout(confirm)!.clipped).toBe(false);
  expect(app.layout("id:import-cancel")!.clipped).toBe(false);
  await app.press(confirm);
  await app.waitFor("id:import-result");
  expect(JSON.parse(app.texts("id:import-result").join(""))).toEqual([
    { token: "p", confirmed: true, selected: [0, 1] },
  ]);
});
