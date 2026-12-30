import { expect, open, test } from "nsh/test";

const fixture = "./workspace-import.fixture.tsx";
const desktop = { platform: "windows", width: 960, height: 740, reducedMotion: true } as const;
const confirm = "id:import-confirm";
const workspace = "id:import-workspace-0";

test("source breadcrumbs open the app picker, preserve selection on cancel and reset on change", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(workspace);
  const path = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => app.texts("id:" + prefix + "-crumb-" + i).join(""));
  expect(path("import", 4)).toEqual(["C:/", "Users", "Dev", ".dsh"]);
  await app.press(workspace);
  await app.press("id:import-crumb-2");
  await app.waitFor("id:file-picker-entry-0");
  expect(path("file-picker", 3)).toEqual(["C:/", "Users", "Dev"]);
  await app.keyboard.press("escape");
  await app.waitFor("id:file-picker-dialog", { state: "gone" });
  expect(app.enabled(confirm)).toBe(true);
  await app.press("id:import-crumb-2");
  await app.waitFor("id:file-picker-entry-0");
  await app.press("id:file-picker-entry-0");
  await app.waitFor("id:file-picker-crumb-3");
  await app.press("id:file-picker-choose");
  await app.waitFor("text:没有可导入的工作区");
  expect(app.enabled(confirm)).toBe(false);
  expect(path("import", 4)).toEqual(["C:/", "Users", "Dev", ".archive"]);
});

test("the same data folder offers close without retry or a second import", async () => {
  const app = await open(fixture, { ...desktop, width: 360, height: 560 });
  await app.waitFor(workspace);
  await app.press("id:import-choose-folder");
  await app.waitFor("id:file-picker-choose");
  await app.press("id:file-picker-choose");
  await app.waitFor("text:已在使用这个目录中的工作区。");
  expect(app.shows(confirm)).toBe(false);
  expect(app.shows("text:重试")).toBe(false);
  await app.press("id:import-cancel");
  await app.waitFor("id:import-result");
  expect(app.texts("id:import-result")).toEqual(["[]"]);
});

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
