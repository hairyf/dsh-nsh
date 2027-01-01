import { expect, open, test } from "nsh/test";

const toast = "id:archive-toast";
const selected = "id:sidebar-session-0";
const other = "id:sidebar-session-1";
const undo = toast + " >> label:Undo";
const desktop = { platform: "windows", width: 1280, height: 800, reducedMotion: true } as const;

test("archive undo restores only the latest chat and preserves the new draft", async () => {
  const app = await open("./archive.fixture.tsx", { ...desktop, clock: {} });
  await app.waitFor(other);
  await app.hover("id:sidebar-session-2");
  await app.press("id:session-archive-inline");
  await app.waitFor("text:Archive refused");
  expect(app.shows(toast)).toBe(false);
  await app.hover(other);
  await app.press("id:session-archive-inline");
  await app.waitFor(undo);
  expect(app.layout(toast)?.height).toBe(42);
  await app.clock!.fastForward(3500);
  await app.hover(selected);
  await app.press("id:session-archive-inline");
  await app.waitFor("id:app-chat-empty");
  await app.type("id:app-composer-input", "new draft");
  await app.clock!.fastForward(2000);
  expect(app.count(toast)).toBe(1);
  await app.press(undo);
  await app.waitFor(selected);
  expect(app.shows(other)).toBe(false);
  expect(app.shows(toast)).toBe(false);
  expect(app.value("id:app-composer-input")).toBe("new draft");
});

test("closing or timing out the archive toast keeps the chat archived", async () => {
  const app = await open("./archive.fixture.tsx", { ...desktop, clock: {} });
  await app.waitFor(other);
  await app.rightClick(other);
  await app.press("id:session-archive");
  await app.waitFor(toast);
  await app.press(toast + " >> label:Close");
  expect(app.shows(toast)).toBe(false);
  expect(app.shows(other)).toBe(false);
  await app.hover(selected);
  await app.press("id:session-archive-inline");
  await app.waitFor(toast);
  await app.clock!.fastForward(5100);
  expect(app.shows(toast)).toBe(false);
  expect(app.shows(selected)).toBe(false);
});

test("an archive undo failure stays visible in the open drawer", async () => {
  const app = await open("./archive.fixture.tsx", {
    ...desktop,
    width: 500,
    host: { params: { rejectUndo: true } },
  });
  await app.waitFor("id:chat-open-drawer");
  await app.press("id:chat-open-drawer");
  await app.rightClick(other);
  await app.press("id:session-archive");
  await app.waitFor(undo);
  await app.press(undo);
  await app.waitFor("text:Restore refused");
  expect(app.shows(other)).toBe(false);
  await app.press("role:alert >> label:Close");
});

for (const [platform, width, colorScheme] of [
  ["ios", 393, "dark"],
  ["android", 390, "light"],
  ["windows", 500, "light"],
] as const) {
  test(platform + " compact archive undo is accessible above the drawer", async () => {
    const app = await open("./archive.fixture.tsx", {
      platform,
      width,
      height: 852,
      colorScheme,
      safeArea: { top: 48, bottom: 24 },
      reducedMotion: true,
      host: { params: { zh: true } },
    });
    await app.waitFor("id:chat-open-drawer");
    await app.press("id:chat-open-drawer");
    await app.waitFor(other);
    const target = platform === "ios" ? selected : other;
    if (platform === "windows") await app.rightClick(target);
    else await app.longPress(target);
    await app.press("id:session-archive");
    await app.waitFor(toast);
    expect(app.shows("text:已归档的聊天")).toBe(true);
    const rect = app.layout(toast)!;
    expect(rect.y >= 48 && !rect.clipped).toBe(true);
    expect(Math.abs(rect.x * 2 + rect.width - width) <= 2).toBe(true);
    await app.press(toast + " >> label:撤销");
    if (platform === "ios") await app.press("id:chat-open-drawer");
    await app.waitFor(target);
    expect(app.shows(toast)).toBe(false);
  });
}
