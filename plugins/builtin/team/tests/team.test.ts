import { expect, open, test } from "nsh/test";

const fixture = "./team.fixture.tsx";
const desktop = { platform: "windows", width: 1200, height: 800, reducedMotion: true } as const;
const toggle = "role:switch[开启智能体团队协作]";

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "dark"],
  ["windows", 480, "light"],
  ["android", 390, "light"],
  ["ios", 360, "dark"],
] as const) {
  test("team mode and disable confirmation on " + platform + width, async () => {
    const app = await open(fixture, { ...desktop, platform, width, colorScheme });
    if (platform === "windows") await app.press("id:chat-model");
    await app.press("id:team-option");
    await app.press(toggle);
    await app.waitFor("text:team/update true");
    await app.press(toggle);
    await app.waitFor("id:team-confirm");
    await app.press("text:取消");
    await app.waitFor("id:team-confirm", { state: "gone" });
    if (platform !== "windows") return;
    await app.press("id:team-board");
    await app.waitFor("text:被依赖阻塞");
    await app.press("id:team-task-one");
    await app.waitFor("text:负责人：Alex");
    await app.press("id:chat-model");
    await app.press("id:team-option");
    await app.press(toggle);
    await app.press("id:team-confirm");
    await app.waitFor("text:team/update false");
    expect(app.shows("id:team-board")).toBe(false);
  });
}

test("draft retries settings and persists the first turn default", async () => {
  const app = await open(fixture, { ...desktop, host: { params: { draft: true, retry: true } } });
  await app.press("id:chat-model");
  await app.press("id:team-option");
  await app.press("id:team-retry");
  await app.press(toggle);
  await app.waitFor("text:team/default true");
  await app.waitFor("id:team-active");
  await app.keyboard.press("mod+shift+5");
  await app.waitFor("id:team-active", { state: "gone" });
});

test("unloading and reloading the host removes the entry and excludes children", async () => {
  const app = await open(fixture, desktop);
  await app.press("id:chat-model");
  await app.waitFor("id:team-option");
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("id:team-option", { state: "gone" });
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("id:team-option");
  expect(app.count("id:team-option")).toBe(1);
  await app.keyboard.press("mod+shift+2");
  await app.waitFor("id:team-option", { state: "gone" });
});

for (const device of [true, false]) {
  test("a stale change after switching " + (device ? "device" : "session"), async () => {
    const app = await open(fixture, { ...desktop, host: { params: { delay: true } } });
    await app.press("id:chat-model");
    await app.press("id:team-option");
    const before = app.layout(toggle);
    await app.press(toggle);
    expect(app.layout(toggle)).toEqual(before);
    expect(app.accessibility(toggle)?.disabled).toBe(true);
    if (device) await app.keyboard.press("mod+shift+5");
    else {
      await app.keyboard.press("mod+shift+3");
      await app.keyboard.press("mod+shift+4");
    }
    await app.keyboard.press("mod+shift+6");
    await app.waitFor("text:team/update true");
    expect(app.shows("id:team-active")).toBe(false);
  });
}
