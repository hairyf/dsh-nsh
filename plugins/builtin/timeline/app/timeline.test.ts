import { expect, open, test } from "nsh/test";

test("disabling timeline unmounts both surfaces without discarding ordinary to-dos", async () => {
  const app = await open("../../../../client/app/tests/conversation-bar.fixture.tsx", {
    platform: "windows",
    width: 1280,
    height: 820,
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("text:Syncing conversation…");
  await app.keyboard.press("mod+shift+3");
  await app.waitFor("id:composer-status-plugin-task-timeline");
  await app.press("id:composer-status-plugin-task-timeline");
  await app.waitFor("text:Startup plan");
  await app.keyboard.press("mod+shift+t");
  await app.waitFor("id:composer-status-plugin-task-timeline", { state: "gone" });
  expect(app.count("text:Run checks")).toBe(0);
  expect(app.count("text:Startup plan")).toBe(0);
  expect(app.shows("text:Verify startup")).toBe(true);
  await app.keyboard.press("mod+shift+t");
  await app.waitFor("text:Startup plan");
  expect(app.count("id:composer-status-plugin-task-timeline")).toBe(1);
});
