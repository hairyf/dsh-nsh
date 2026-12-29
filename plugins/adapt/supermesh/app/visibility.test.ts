import { expect, open, test } from "nsh/test";

for (const [platform, width, height, colorScheme] of [
  ["android", 390, 840, "dark"], ["ios", 1180, 820, "light"],
  ["windows", 390, 840, "light"], ["windows", 1280, 840, "dark"],
] as const) {
  test(`${platform} ${width}: Supermesh management, search, routes and commands follow the local platform`, async () => {
    const app = await open("./visibility.fixture.tsx", { platform, width, height, colorScheme, reducedMotion: true });
    const desktop = platform === "windows";
    await app.waitFor("id:plugin-item-@deepseek-ai/dsh-client-ui-sidechat");
    await app.keyboard.press("mod+shift+r");
    expect(app.texts("id:state")).toEqual([desktop
      ? "true|true|supermesh,other,notes,btw,supermesh|supermesh"
      : "true|false|other,notes,btw|blocked"]);
    expect(app.texts("id:draft")).toEqual([desktop ? "empty" : "/SuPeRmEsH keep"]);
    if (!desktop) expect(app.texts("id:notice")).toEqual(["Command unavailable"]);
    await app.type("id:plugins-search", "supermesh");
    for (const tab of ["market", "installed"]) {
      await app.press(`id:plugins-tab-${tab}`);
      await app.waitFor(desktop ? "id:plugin-item-dsh-supermesh" : "text:No matching plugins found");
      expect(app.shows("id:plugin-item-dsh-supermesh")).toBe(desktop);
      expect(app.shows("id:plugin-enabled-dsh-supermesh")).toBe(desktop);
    }
  });
}
