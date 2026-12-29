import { expect, open, test } from "nsh/test";

test("sidebar: retained header props still derive live navigation after a hot update", async () => {
  const app = await open("./sidebar-header.fixture.tsx", { platform: "windows", width: 360, height: 720, reducedMotion: true });
  const plugin = "id:app-nav-plugin-sample";
  await app.waitFor("id:app-nav-schedules");
  expect(app.shows(plugin)).toBe(false);
  await app.press("id:toggle");
  await app.waitFor(plugin);
  await app.press(plugin);
  expect(app.texts("id:page")).toEqual(["plugin:sample"]);
  await app.press("id:app-nav-schedules");
  expect(app.texts("id:page")).toEqual(["schedules"]);
  await app.press("id:toggle");
  await app.waitFor(plugin, { state: "gone" });
  expect(app.count("id:app-nav-schedules")).toBe(1);
});

const fixture = "./sidebar-header.fixture.tsx";
const classic = { platform: "windows", width: 320, height: 720, reducedMotion: true, host: { params: { classic: true } } } as const;
const more = "id:app-nav-more";
const popup = "id:app-nav-more-popup";
const chat = "id:app-nav-chats";
const schedule = "id:app-nav-schedules";
const plugin = "id:app-nav-plugin-sample";
const library = "id:app-nav-plugins";

test("classic sidebar: unpin without opening a page, persist per device, navigate and restore in order", async () => {
  const app = await open(fixture, classic);
  await app.press("id:toggle");
  await app.waitFor(plugin);
  expect(app.shows(more)).toBe(false);
  await app.hover(chat);
  expect(app.shows(chat + "-unpin")).toBe(false);
  expect(app.shows(schedule + "-unpin")).toBe(false);
  for (const item of [schedule, plugin]) {
    await app.hover(item);
    await app.waitFor(item + "-unpin");
    await app.press(item + "-unpin");
    await app.waitFor(item, { state: "gone" });
    expect(app.texts("id:page")).toEqual(["chats"]);
    await app.hover(library);
    await app.waitFor(more);
    expect(app.shows(library + "-unpin")).toBe(false);
    const last = app.layout(library)!;
    const button = app.layout(more)!;
    expect(button.x > last.x + last.width / 2 && button.x + button.width <= last.x + last.width).toBe(true);
    expect(Math.abs(button.y + button.height / 2 - last.y - last.height / 2) < 1).toBe(true);
  }
  await app.waitUntil(() => Object.entries(app.storage()).some(([key, raw]) =>
    key.startsWith("sidebar.unpinned.v1:") && JSON.parse(raw).length === 2));
  const restored = await open(fixture, { ...classic, storage: app.storage() });
  await restored.press("id:toggle");
  await restored.hover(library);
  await restored.press(more);
  await restored.waitFor(popup + " >> " + plugin);
  for (const item of [schedule, plugin]) {
    expect(restored.shows(popup + " >> " + item + "-pin")).toBe(true);
  }
  await restored.press(plugin);
  await restored.waitFor(popup, { state: "gone" });
  expect(restored.texts("id:page")).toEqual(["plugin:sample"]);
  expect(restored.shows(plugin)).toBe(false);
  await restored.press(library);
  expect(restored.texts("id:page")).toEqual(["plugins"]);
  await restored.hover(library);
  await restored.press(more);
  await restored.press(schedule);
  expect(restored.texts("id:page")).toEqual(["schedules"]);
  await restored.hover(library);
  await restored.press(more);
  for (const item of [schedule, plugin]) {
    await restored.press(item + "-pin");
    await restored.waitFor(item + "-pin", { state: "gone" });
    expect(restored.texts("id:page")).toEqual(["schedules"]);
  }
  await restored.waitFor(popup, { state: "gone" });
  expect(restored.shows(more)).toBe(false);
  const positions = [chat, schedule, plugin, library].map(item => restored.layout(item)!.y);
  expect(positions.every((y, index) => !index || y > positions[index - 1])).toBe(true);
  await app.press("id:remote");
  await app.waitFor(schedule);
  expect(app.shows(more)).toBe(false);
  await app.press("id:local");
  await app.hover(library);
  await app.waitFor(more);
  expect(app.shows(schedule)).toBe(false);
});

test("classic sidebar: a removed dynamic shortcut disappears from More and keeps its preference on return", async () => {
  const app = await open(fixture, classic);
  await app.press("id:toggle");
  await app.hover(plugin);
  await app.press(plugin + "-unpin");
  await app.hover(library);
  await app.waitFor(more);
  await app.press("id:toggle");
  await app.hover(library);
  await app.waitFor(more, { state: "gone" });
  await app.press("id:toggle");
  await app.hover(library);
  await app.waitFor(more);
  await app.press(more);
  await app.waitFor(popup + " >> " + plugin);
});

for (const platform of ["windows", "android", "ios"] as const) {
  const rail = platform === "windows";
  test("classic sidebar: " + (rail ? "rail context menu" : platform + " touch pin") + " restores a shortcut", async () => {
    const app = await open(fixture, { ...classic, platform, host: { params: { classic: true, rail } } });
    await app.waitFor(schedule);
    if (rail) await app.rightClick(schedule);
    await app.waitFor(schedule + "-unpin");
    await app.press(schedule + "-unpin");
    await app.waitFor(more);
    expect(app.texts("id:page")).toEqual(["chats"]);
    await app.press(more);
    await app.waitFor(popup + " >> " + schedule);
    await app.press(schedule + "-pin");
    await app.waitFor(more, { state: "gone" });
    expect(app.shows(schedule)).toBe(true);
    expect(app.texts("id:page")).toEqual(["chats"]);
  });
}
