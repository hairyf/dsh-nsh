import { expect, open, test } from "nsh/test";

const phone = { width: 390, height: 800, platform: "android" } as const;
const desktop = { width: 1000, height: 800, platform: "windows" } as const;
const roomSearch = "label:Search folders or paths";
const multi = "role:switch[Multiple]";

test("team workspace uses shared names and groups Chinese before case-insensitive English", async () => {
  const app = await open("./folder.fixture.tsx", { ...desktop, host: { params: { named: true } } });
  await app.waitFor("id:bot-workspace >> text:DS Bot");
  await app.press("id:bot-workspace");
  await app.waitFor("text:代理工作区");
  const top = (name: string) => app.layout("id:bot-workspace-search >> text:" + name)!.y;
  expect(top("代理工作区")).toBeLessThan(top("Alpha"));
  expect(top("默认工作区")).toBeLessThan(top("Alpha"));
  expect(top("Alpha")).toBeLessThan(top("automations"));
  expect(top("automations")).toBeLessThan(top("DS Bot"));
  await app.press("text:代理工作区");
  await app.waitFor("id:bot-workspace >> text:代理工作区");
  await app.waitFor("text:team:/work/beta");
});

for (const view of [desktop, { ...phone, width: 320, colorScheme: "dark" as const }]) {
  test(`DS Bot folders ${view.width}: search contains folders only; footer actions align bottom right`, async () => {
    const app = await open("./folder.fixture.tsx", view);
    await app.press("id:room");
    await app.waitFor("text:Alpha");
    expect(app.shows("role:option[Browse folders…]")).toBe(false);
    expect(app.shows("text:Enter a path…")).toBe(false);
    await app.press(multi);
    expect(app.shows("text:Enter paths…")).toBe(false);
    const actions = app.layout("id:room-actions")!;
    const done = app.layout("id:room-done")!;
    expect(Math.abs(actions.x + actions.width - done.x - done.width) <= 2).toBe(true);
    expect(Math.abs(actions.y + actions.height - done.y - done.height) <= 2).toBe(true);
    for (const key of [multi, "id:room-browse", "id:room-cancel", "id:room-done"]) {
      const field = app.layout(key)!;
      expect(field.clipped).toBe(false);
      expect(
        field.x >= actions.x - 1 && field.x + field.width <= actions.x + actions.width + 1,
      ).toBe(true);
    }
    await app.type(roomSearch, "not-found");
    await app.waitFor("text:No matches");
    await app.press("id:room-browse");
    await app.waitFor("id:room-picker-dialog");
    await app.press("id:room-picker-cancel");
    await app.waitFor("id:room-done");
    await app.press("id:room-cancel");
    await app.waitFor("text:writes:0 primary: extras:");
  });
}

test("DS Bot folders: stage, promote an extra, commit once and collapse to single", async () => {
  const app = await open("./folder.fixture.tsx", phone);
  await app.press("id:bot-folder");
  await app.waitFor("text:Alpha");
  await app.press(multi);
  await app.press("text:Alpha");
  await app.press("text:Beta");
  await app.waitFor("text:Done (3)");
  expect(app.shows("text:writes:0 primary: extras:")).toBe(true);
  await app.press("role:option[Team workspace]");
  await app.waitFor("text:Done (2)");
  await app.press("id:bot-folder-done");
  await app.waitFor("text:writes:1 primary:/work/alpha extras:/work/beta");
  await app.waitFor("label:alpha +1 · /work/alpha, /work/beta");
  await app.press("id:bot-folder");
  await app.waitFor("text:Done (2)");
  await app.press(multi);
  await app.press("id:bot-folder-done");
  await app.waitFor("text:writes:2 primary:/work/alpha extras:");
});

test("DS Bot folders: browser back and staged multi cancellation never write", async () => {
  const app = await open("./folder.fixture.tsx", phone);
  await app.press("id:room");
  await app.waitFor("text:Each Bot's own folder");
  await app.press(multi);
  await app.press("text:Alpha");
  await app.press("id:room-browse");
  await app.waitFor("text:Project");
  await app.press("id:room-picker-toggle-0");
  await app.back();
  await app.waitFor(roomSearch);
  await app.waitFor("text:Done (2)");
  await app.back();
  await app.waitFor(roomSearch, { state: "gone" });
  await app.waitFor("text:writes:0 primary: extras:");
});

test("DS Bot folders: creation combines known and browsed paths without replacing the primary", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:new");
  await app.waitFor("text:Alpha");
  await app.press(multi);
  await app.press("text:Alpha");
  await app.press("id:new-browse");
  await app.press("id:new-picker-toggle-0");
  await app.press("id:new-picker-choose");
  await app.waitFor("text:Done (3)");
  await app.press("id:new-done");
  await app.waitFor("text:writes:1 primary: extras:/work/alpha,/work/project");
});

test("DS Bot folders: team and private only allow single, disabled cannot open", async () => {
  const app = await open("./folder.fixture.tsx", phone);
  await app.press("id:bot-workspace");
  await app.waitFor("text:Alpha");
  expect(app.shows(multi)).toBe(false);
  await app.press("text:Alpha");
  await app.waitFor("text:team:/work/alpha");
  await app.press("id:private");
  await app.waitFor("text:Alpha");
  expect(app.shows(multi)).toBe(false);
  await app.press("id:private-browse");
  await app.press("id:private-picker-cancel");
  await app.press("id:private-cancel");
  await app.waitFor("text:writes:0 primary: extras:");
  let code;
  try {
    await app.press("id:locked");
  } catch (e) {
    code = (e as { code: string }).code;
  }
  expect(code).toBe("ERR_NSH_TEST_DISABLED");
  expect(app.shows("id:locked-search")).toBe(false);
});

test("DS Bot folders: search path and retry the exact failed save", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:bot-folder");
  await app.waitFor("text:Beta");
  await app.type("id:bot-folder-search", "/work/beta");
  await app.waitFor("text:Alpha", { state: "gone" });
  await app.press("text:Beta");
  await app.waitFor("text:Try saving again");
  await app.press("text:Retry");
  await app.waitFor("text:writes:2 primary:/work/beta extras:");
});

test("DS Bot single choice: rejected save stays in the dialog and retries the selected option", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:mode");
  await app.press("role:option[Everyone]");
  await app.waitFor("text:Save failed");
  await app.press("id:mode-retry");
  await app.waitFor("id:mode-backdrop", { state: "gone" });
  await app.waitFor("id:mode >> text:Everyone");
});

const backdrop = "id:room-backdrop";
const outside = { position: { x: 6, y: 6 } };

test("DS Bot room folder: filter by path, keyboard-select, retry save and clear", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:room");
  await app.waitFor(backdrop);
  await app.type(roomSearch, "/work/beta");
  await app.waitFor("text:Alpha", { state: "gone" });
  await app.keyboard.press("enter");
  await app.waitFor("text:Try saving again");
  await app.press("text:Retry");
  await app.waitFor("text:writes:2 primary:/work/beta extras:");
  await app.waitFor("id:room >> text:beta");
  await app.press("id:room");
  await app.press("role:option[Each Bot's own folder]");
  await app.waitFor("text:writes:3 primary: extras:");
});

test("DS Bot room folder: staging, Esc and Cancel discard, backdrop commits exactly once", async () => {
  const app = await open("./folder.fixture.tsx", { ...desktop, width: 390, colorScheme: "dark" });
  for (const cancel of ["escape", "button", "backdrop"]) {
    await app.press("id:room");
    await app.waitFor("text:Alpha");
    await app.press(multi);
    await app.press("text:Alpha");
    await app.press("text:Beta");
    await app.waitFor("text:Done (3)");
    await app.press("role:option[Each Bot's own folder]");
    await app.waitFor("text:Done (2)");
    if (cancel === "escape") {
      await app.type(roomSearch, "not-found");
      await app.waitFor("text:No matches");
      await app.keyboard.press("escape");
    } else if (cancel === "button") await app.press("text:Cancel");
    else await app.press(backdrop, outside);
    await app.waitFor(backdrop, { state: "gone" });
    await app.waitFor(
      cancel === "backdrop"
        ? "text:writes:1 primary:/work/alpha extras:/work/beta"
        : "text:writes:0 primary: extras:",
    );
  }
  await app.press("id:room");
  await app.waitFor("text:Done (2)");
  await app.press(multi);
  await app.press("id:room-done");
  await app.waitFor("text:writes:2 primary:/work/alpha extras:");
});

test("DS Bot room folder: failed backdrop commit reopens the draft for retry", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:room");
  await app.press(multi);
  await app.press("text:Beta");
  await app.press("role:option[Each Bot's own folder]");
  await app.press(backdrop, outside);
  await app.waitFor("text:Try saving again");
  await app.press("text:Retry");
  await app.waitFor("text:writes:2 primary:/work/beta extras:");
});

test("DS Bot room folder: browse, go up, reveal hidden items, create and use a folder", async () => {
  const app = await open("./folder.fixture.tsx", { ...phone, width: 320, colorScheme: "dark" });
  await app.press("id:room");
  await app.press("text:Browse folders…");
  await app.press("text:Project");
  await app.waitFor("id:room-picker-crumb-1");
  await app.press("id:room-picker-crumb-0");
  await app.press("id:room-picker-hidden");
  await app.waitFor("text:.hidden");
  await app.press("id:room-picker-new");
  await app.type("id:room-picker-name", "feature");
  await app.press("id:room-picker-create");
  await app.waitFor("id:room-picker-crumb-1");
  await app.press("id:room-picker-choose");
  await app.waitFor("text:writes:1 primary:/work/feature extras:");
  await app.waitFor("id:room >> text:feature");
});
