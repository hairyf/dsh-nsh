import { expect, open, test } from "nsh/test";
import { inputBundle, readBundle } from "../../plugins/builtin/speech/meta";
import { thirdKernelMeta } from "../../plugins/builtin/kernel/meta";

for (const [platform, width, colorScheme] of [
  ["windows", 1100, "light"],
  ["android", 360, "dark"],
] as const) {
  test(`${platform}: speech and kernel settings with offline capability probes`, async () => {
    const app = await open("./configuration.fixture.tsx", {
      platform,
      width,
      height: 850,
      colorScheme,
      reducedMotion: true,
    });
    await app.press("id:plugins-tab-installed");
    await app.waitFor("text:Recommended plugins");
    for (const [name, page] of [
      [readBundle, "read-aloud"],
      [inputBundle, "voice-input"],
    ]) {
      const chip = "id:plugin-settings-" + name;
      const toggle = "id:plugin-enabled-" + name;
      await app.waitFor(chip);
      const bounds = app.layout(chip)!;
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(app.layout(toggle)!.x);
      expect(app.texts(chip)).toEqual(["Settings"]);
      await app.press(chip);
      await app.waitFor("id:app-" + page + "-page");
      expect(app.shows("id:plugin-details")).toBe(true);
      await app.press("id:plugin-details-back");
      await app.press("id:plugins-tab-installed");
      await app.waitFor(chip);
      expect(app.texts(chip)).toEqual(["Settings"]);
    }
    const name = thirdKernelMeta.packageName;
    expect(app.shows("id:plugin-settings-" + name)).toBe(false);
    await app.press("id:plugin-item-" + name);
    await app.waitFor("text:Offline");
    await app.press("id:plugin-details-back");
    await app.waitFor("id:plugins-page");
  });
}
