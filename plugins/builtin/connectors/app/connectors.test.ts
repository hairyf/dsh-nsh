import { expect, open, test } from "nsh/test";

test("official connector actions wrap below the heading with large text", async () => {
  const app = await open("./connectors.fixture.tsx", {
    platform: "ios", width: 360, height: 900, fontScale: 1.4, reducedMotion: true,
  });
  await app.waitFor("id:mcp-add");
  const heading = app.layout("text:Official connectors")!;
  const add = app.layout("id:mcp-add")!;
  const importAction = app.layout("id:mcp-import")!;
  expect(importAction.y >= heading.y + heading.height).toBe(true);
  expect(importAction.x + importAction.width <= add.x).toBe(true);
  expect(add.x + add.width <= 344).toBe(true);
});

for (const [platform, width, colorScheme] of [
  ["windows", 1120, "dark"],
  ["android", 390, "light"],
] as const) {
  test(
    platform + " official connectors show account actions and install a pinned release",
    async () => {
      const app = await open("./connectors.fixture.tsx", {
        platform,
        width,
        height: 880,
        colorScheme,
        reducedMotion: true,
      });
      await app.waitFor("id:connector-card-feishu");
      const first = app.layout("id:connector-card-feishu")!;
      const second = app.layout("id:connector-card-wecom")!;
      expect(first.y === second.y).toBe(width > 700);
      expect(app.shows("id:mcp-add")).toBe(true);
      expect(app.shows("id:connector-install-feishu")).toBe(false);
      await app.press("id:connector-item-feishu");
      await app.waitFor("text:Sign in");
      await app.press("id:connector-account-login");
      await app.waitFor("text:Disconnect");
      await app.press("id:connector-account-logout");
      await app.waitFor("text:Sign out of Feishu?");
      await app.press("id:connector-account-confirm");
      await app.waitFor("text:Sign in");
      await app.press("id:connector-detail-close");
      await app.press("id:connector-enabled-feishu");
      await app.waitFor("text:Disabled");
      await app.press("id:connector-enabled-feishu");
      await app.waitFor("id:connector-activation");
      await app.press("id:connector-activate-now");
      await app.waitFor("text:Disconnect");
      await app.press("id:connector-detail-close");
      await app.press("id:connector-item-wecom");
      await app.waitFor("id:connector-detail");
      await app.press("id:connector-detail-install-wecom");
      await app.waitFor("id:plugins-install-run");
      await app.press("id:plugins-install-run");
      await app.waitFor("text:Installed");
    },
  );
}

test("disabling connectors removes the tab and editor and releases its account watch", async () => {
  const app = await open("./connectors.fixture.tsx", {
    platform: "windows",
    width: 1120,
    height: 820,
    reducedMotion: true,
  });
  await app.waitFor("id:mcp-add");
  await app.press("id:mcp-add");
  await app.type("id:mcp-name", "Unsaved");
  await app.keyboard.press("mod+shift+5");
  await app.waitFor("id:library-tab-connectors", { state: "gone" });
  expect(app.count("id:mcp-name")).toBe(0);
  expect(app.count("id:library-connectors-page")).toBe(0);
  await app.keyboard.press("mod+shift+5");
  await app.waitFor("id:library-tab-connectors");
  await app.press("id:library-tab-connectors");
  await app.waitFor("id:mcp-add");
  await app.press("id:mcp-add");
  expect(app.value("id:mcp-name")).toBe("");
});
