import { expect, open, test } from "nsh/test";

test("worktree hover follows list projections and component activation without opening sessions", async () => {
  const app = await open("./hover.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 600,
    reducedMotion: true,
  });
  const topic = "id:sidebar-session-topic";
  const branch = "text:dsh/topic";
  async function update(shortcut: string) {
    await app.hover("id:sidebar-session-other");
    await app.keyboard.press(shortcut);
    await app.hover(topic);
    await app.wait(650);
  }
  await app.waitFor(topic);
  expect(app.shows(branch)).toBe(false);
  await app.hover(topic);
  await app.waitFor(branch);
  await app.waitFor("text:Worktree · from origin/main");
  await update("mod+shift+b");
  await app.waitFor("text:Worktree · from abcdef0");
  await update("mod+shift+l");
  expect(app.shows(branch)).toBe(false);
  await update("mod+shift+l");
  await app.waitFor(branch);
  await update("mod+shift+d");
  expect(app.shows(branch)).toBe(false);
  await update("mod+shift+d");
  await app.waitFor(branch);
  await app.hover("id:sidebar-session-other");
  await app.wait(650);
  expect(app.shows(branch)).toBe(false);
});
