import { expect, open, test } from "nsh/test";
import { selectRelease } from "../../shared/app-releases";

const entry = "./app-update.fixture.tsx";

test("only published builds with a signed manifest are offered in version order", () => {
  const release = (tag_name: string) => ({
    tag_name,
    prerelease: tag_name.includes("-"),
    draft: false,
    published_at: "",
    assets: [{ name: "latest.json" }, { name: "latest.json.sig" }],
  });
  const releases = [
    release("v0.1.0"),
    release("v0.2.0-alpha.9"),
    release("v0.2.0-alpha.10"),
    { ...release("v0.3.0"), draft: true },
    { ...release("v0.4.0"), assets: [{ name: "latest.json" }] },
  ];
  expect(selectRelease(releases, false)?.tag_name).toBe("v0.1.0");
  expect(selectRelease(releases, true)?.tag_name).toBe("v0.2.0-alpha.10");
  expect(selectRelease([...releases, release("v0.2.0")], true)?.tag_name).toBe("v0.2.0");
});

for (const platform of ["windows", "macos", "android", "ios"] as const) {
  test(`app update actions on ${platform}`, async () => {
    const desktop = platform === "windows" || platform === "macos";
    const width = platform === "windows" ? 1266 : 360;
    const app = await open(entry, {
      platform,
      width,
      height: platform === "windows" ? 853 : 680,
      reducedMotion: true,
      clock: {},
      colorScheme: platform === "windows" || platform === "ios" ? "dark" : "light",
    });
    expect(app.shows("id:app-update")).toBe(false);
    await app.waitFor("text:发现新版本");
    expect(app.shows("text:GitHub")).toBe(platform !== "ios");
    await app.press("id:update-disable-checks");
    await app.press("id:app-update-dismiss");
    await app.waitFor("text:有新版本更新");
    const controls = ["id:settings-app-update", "id:update-automatic", "id:update-preview", "text:源代码"];
    const positions = controls.map(selector => app.layout(selector)!.y);
    expect(positions.every((y, i) => !i || positions[i - 1] < y)).toBe(true);
    expect(JSON.parse(app.storage()["app.updates"])).toEqual({ automatic: false, preview: false });
    expect(app.shows("id:app-update")).toBe(desktop);
    await app.press("id:settings-app-update");
    await app.waitFor("id:app-update-confirm");
    expect(app.shows("id:update-disable-checks")).toBe(false);
    await app.press("id:app-update-confirm");
    if (platform === "ios") {
      await app.waitFor("text:https://example.com/app");
      return;
    }
    await app.waitFor("text:47%");
    await app.press("id:app-update-dismiss");
    await app.waitFor("id:settings-app-update");
    if (desktop) {
      const bounds = app.layout("id:app-update")!;
      expect(bounds.x).toBeGreaterThan(width / 2);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      await app.press("id:app-update");
    } else {
      await app.press("id:settings-app-update");
      await app.press("id:app-update-confirm");
    }
    const action = desktop ? "id:app-update" : "id:app-update-confirm";
    await app.waitFor("text:47%");
    await app.waitFor("text:重试");
    await app.press(action);
    await app.waitFor("text:47%");
    await app.waitFor(desktop ? "text:重新启动" : "text:立即安装");
    await app.press(action);
    await app.waitFor("text:installed");
  });
}

test("preview preference updates the available build even with automatic checks off", async () => {
  const app = await open(entry, {
    platform: "windows",
    width: 1200,
    height: 900,
    clock: {},
    reducedMotion: true,
    storage: { "app.updates": JSON.stringify({ automatic: false, preview: false }) },
  });
  await app.wait(800);
  expect(app.shows("id:app-update-dialog")).toBe(false);
  await app.press("id:update-preview");
  await app.waitFor("text:0.2.0-alpha.3");
  expect(JSON.parse(app.storage()["app.updates"])).toEqual({ automatic: false, preview: true });
  await app.keyboard.press("escape");
  await app.press("id:update-preview");
  await app.waitFor("text:0.1.0");
  await app.press("id:app-update-dismiss");
  await app.press("id:update-automatic");
  expect(JSON.parse(app.storage()["app.updates"])).toEqual({ automatic: true, preview: false });
});
