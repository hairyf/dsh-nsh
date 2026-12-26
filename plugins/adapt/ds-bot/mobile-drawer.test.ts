import { expect, open, test } from "nsh/test";

const atlas = "id:bot-row-bot:a", drawer = "id:bot-mobile-drawer";
const selection = "ds-bot.selected.one";
const phone = { width: 390, height: 800, reducedMotion: true };

for (const platform of ["android", "ios"] as const) {
  test(`DS Bot: ${platform} drawer keeps the selected chat, draft and reading position`, async () => {
    const app = await open("./history-fill.fixture.tsx", { ...phone, platform });
    const target = "id:bot-row-bot:search", anchor = "text:Line 61";
    await app.waitFor(target);
    await app.press(target);
    await app.waitFor("text:100,");
    await app.type("id:bot-input", "unfinished");
    await app.scroll("id:app-message-list", -5000);
    await app.waitFor(anchor);
    await app.scroll("id:app-message-list", 40);
    const y = app.layout(anchor)!.y;
    const button = app.layout("id:bot-back")!;
    expect([button.width, button.height]).toEqual([44, 44]);

    await app.press("id:bot-back");
    await app.waitFor(drawer);
    expect(app.storage()["ds-bot.selected.first"]).toBe("bot:search");
    expect(Math.abs(app.layout(drawer)!.width - phone.width * 0.85) <= 1).toBe(true);
    await app.press(target);
    await app.waitFor(anchor);
    expect(app.shows(drawer)).toBe(false);
    expect(app.value("id:bot-input")).toBe("unfinished");
    expect(Math.abs(app.layout(anchor)!.y - y) < 3).toBe(true);
    expect(app.texts("id:trace")).toEqual(["100,"]);
  });
}

test("DS Bot: Android back leaves details first, then opens and dismisses the drawer", async () => {
  const app = await open("./bot.fixture.tsx", { ...phone, platform: "android", colorScheme: "dark" });
  await app.waitFor(atlas);
  await app.press(atlas);
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  await app.waitFor("id:bot-detail-pane");
  await app.back();
  await app.waitFor("text:Hello");
  expect(app.shows("id:bot-detail-pane")).toBe(false);
  expect(app.shows(drawer)).toBe(false);
  await app.back();
  await app.waitFor(drawer);
  expect(app.storage()[selection]).toBe("bot:a");
  await app.setViewport(500, 800);
  expect(Math.abs(app.layout(drawer)!.width - 340) <= 1).toBe(true);
  await app.back();
  await app.waitFor("text:Hello");
  expect(app.shows(drawer)).toBe(false);
  expect(app.storage()[selection]).toBe("bot:a");
});

test("DS Bot: room selection and incoming notification close the mobile drawer", async () => {
  const app = await open("./bot.fixture.tsx", { ...phone, platform: "ios" });
  await app.waitFor(atlas);
  await app.press(atlas);
  await app.waitFor("text:Hello");
  await app.press("id:bot-back");
  await app.press("id:bot-row-room:g");
  await app.waitFor("text:Group reply");
  expect(app.shows(drawer)).toBe(false);
  expect(app.storage()[selection]).toBe("room:g");
  await app.press("id:bot-back");
  await app.waitFor(drawer);
  await app.keyboard.press("mod+shift+j");
  await app.waitFor("text:Hello");
  expect(app.shows(drawer)).toBe(false);
  expect(app.storage()[selection]).toBe("bot:a");
});

const openDrawer = "id:chat-open-drawer";

for (const width of [360, 500] as const) {
  test(`DS Bot: Windows ${width} uses the classic drawer frame, including the title area`, async () => {
    const app = await open("./sidebar-header.fixture.tsx", {
      ...phone, platform: "windows", width, colorScheme: width === 500 ? "dark" : "light",
    });
    await app.waitFor(openDrawer);
    await app.press(openDrawer);
    await app.waitFor("id:dsh-nsh-sidebar");
    const classic = app.layout("id:dsh-nsh-sidebar")!;
    const classicKey = app.layout("id:mode-switch")!;
    await app.press("id:mode-switch");
    await app.waitFor(drawer);
    const bot = app.layout(drawer)!;
    expect(Math.abs(bot.width - Math.min(width - 44, 340)) <= 1).toBe(true);
    for (const field of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(bot[field] - classic[field]) <= 1).toBe(true);
    }
    expect(Math.abs(app.layout("id:mode-switch")!.y - classicKey.y) <= 1).toBe(true);
    expect(app.shows("id:desktop-title-search")).toBe(false);
    for (const id of ["app-nav-schedules", "app-nav-plugin-supermesh", "app-nav-devices", "app-nav-settings"]) {
      expect(app.shows(`${drawer} >> id:${id}`)).toBe(true);
    }
    await app.keyboard.press("escape");
    await app.waitFor(drawer, { state: "gone" });
    expect(app.shows(atlas)).toBe(false);
    expect(app.shows("id:desktop-title-search")).toBe(false);
    await app.press(openDrawer);
    await app.press(atlas);
    await app.waitFor("text:Hello Atlas");
    expect(app.shows("id:bot-back")).toBe(false);
    expect(app.count(openDrawer)).toBe(1);
  });
}

test("DS Bot: the shell switches to a Windows sheet below either compact breakpoint", async () => {
  const app = await open("./sidebar-header.fixture.tsx", {
    platform: "windows", width: 1100, height: 800, reducedMotion: true,
  });
  await app.waitFor("id:mode-switch");
  await app.press("id:mode-switch");
  await app.waitFor(atlas);
  await app.press(atlas);
  await app.waitFor("text:Hello Atlas");
  for (const [width, height] of [[839, 800], [1100, 479]] as const) {
    await app.setViewport(width, height);
    await app.waitFor(openDrawer);
    expect(app.shows("id:desktop-title-search")).toBe(false);
    await app.press(openDrawer);
    await app.waitFor(drawer);
    expect(Math.abs(app.layout(drawer)!.width - 340) <= 1).toBe(true);
    await app.setViewport(840, 480);
    await app.waitFor("id:desktop-title-search");
    expect(app.shows(drawer)).toBe(false);
    expect(app.shows("text:Hello Atlas")).toBe(true);
  }
});

test("DS Bot: closing the Windows sheet and resizing retain selection and draft", async () => {
  const app = await open("./bot.fixture.tsx", { ...phone, platform: "windows", width: 580 });
  await app.waitFor(atlas);
  await app.press(atlas);
  await app.waitFor("text:Hello");
  await app.type("id:bot-input", "keep this draft");
  await app.press(openDrawer);
  await app.waitFor(drawer);
  expect(app.storage()[selection]).toBe("bot:a");
  await app.keyboard.press("escape");
  await app.waitFor(drawer, { state: "gone" });
  expect(app.value("id:bot-input")).toBe("keep this draft");
  await app.press(openDrawer);
  await app.setViewport(1100, 800);
  await app.waitFor(drawer, { state: "gone" });
  expect(app.shows(atlas)).toBe(true);
  expect(app.shows("id:desktop-title-search")).toBe(true);
  await app.setViewport(580, 800);
  await app.waitFor(openDrawer);
  expect(app.shows(drawer)).toBe(false);
  expect(app.shows(atlas)).toBe(false);
  expect(app.value("id:bot-input")).toBe("keep this draft");
});
