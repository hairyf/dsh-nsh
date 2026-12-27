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
