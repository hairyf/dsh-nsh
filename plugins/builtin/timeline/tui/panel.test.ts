import { expect, open, test } from "nsh/test";

test("terminal: disabling Timeline unmounts the active panel and footer", async () => {
  const app = await open("../../sidechat/tui/panel.fixture.tsx", {
    width: 132 * 8,
    height: 36 * 16,
  });
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  await app.waitFor("id:tui-composer-input");
  await app.keyboard.press("ctrl+shift+5");
  await app.waitFor("id:tui-plan-progress");
  await app.press("id:tui-plan-progress");
  await app.waitFor("text:Verify changes");
  await app.keyboard.press("ctrl+shift+4");
  await app.waitUntil(() => !app.shows("text:Verify changes"));
  expect(app.count("id:tui-plan-progress")).toBe(0);
  expect(app.count("id:tui-panel-tab-plugin:timeline")).toBe(0);
});
