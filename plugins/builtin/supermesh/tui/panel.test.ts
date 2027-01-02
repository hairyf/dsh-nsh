import { expect, open, test } from "nsh/test";

test("terminal: Supermesh panel retries failed counts independently", async () => {
  const app = await open("./panel.fixture.tsx", { width: 960, height: 640 });
  await app.waitFor("id:tui-launchpad-input");
  await app.keyboard.press("ctrl+n");
  await app.waitFor("id:tui-composer-input");
  await app.keyboard.press("ctrl+b");
  await app.waitFor("id:tui-split-panel");
  // With Sidechat and Timeline enabled, Supermesh occupies the tenth shortcut.
  await app.keyboard.press("0");
  await app.waitFor("id:supermesh-refresh");
  await app.waitFor("text:Tickets offline");
  // Section headings include width-dependent rules. Match the complete status line instead.
  await app.waitUntil(() => app.shows("text:状态：running") || app.shows("text:State: running"));
  const zh = app.shows("text:状态：running");
  await app.waitFor(zh ? "text:待回复提问：1" : "text:Asks: 1");
  expect(app.shows(zh ? "text:排队中：0" : "text:Queued: 0")).toBe(false);
  await app.keyboard.press("r");
  await app.waitFor(zh ? "text:排队中：5" : "text:Queued: 5");
  await app.waitFor(zh ? "text:已完成：17" : "text:Done: 17");
  expect(app.shows("text:Tickets offline")).toBe(false);
});
