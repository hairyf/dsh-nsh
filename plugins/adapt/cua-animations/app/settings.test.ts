import { expect, open, test } from "nsh/test";

const item = "id:plugin-item-@deepseek-ai/dsh-cua-animations";
const control = "role:switch[Show operation animations]";

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"],
  ["windows", 390, "dark"],
  ["android", 360, "light"],
] as const) {
  test(`animation preferences ${platform} ${width} ${colorScheme}: open, toggle and reopen`, async () => {
    const app = await open("./settings.fixture.tsx", {
      platform,
      width,
      height: 820,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor(item);
    expect(app.shows("id:plugin-settings-@deepseek-ai/dsh-cua-animations")).toBe(false);
    await app.press("id:plugin-menu-@deepseek-ai/dsh-cua-animations");
    await app.waitFor("text:View details");
    expect(app.shows("text:Disable")).toBe(false);
    expect(app.shows("text:Remove")).toBe(false);
    await app.press("text:View details");
    await app.press(item);
    await app.waitFor(control);
    expect(app.accessibility(control)?.checked).toBe("true");
    const bounds = app.layout(control)!;
    expect(bounds.x + bounds.width <= width).toBe(true);
    await app.press(control);
    await app.waitFor("text:saving");
    expect(app.enabled(control)).toBe(false);
    await app.press("text:Finish");
    await app.waitUntil(() => app.accessibility(control)?.checked === "false");
    await app.press("id:cua-animations-back");
    await app.press("id:plugins-tab-installed");
    await app.press(item);
    await app.waitFor(control);
    expect(app.accessibility(control)?.checked).toBe("false");
  });
}

test("failed animation writes reload the revision, stale writes cannot affect the next device", async () => {
  const app = await open("./settings.fixture.tsx", {
    platform: "windows",
    width: 900,
    height: 800,
  });
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor(control);
  await app.press("text:Conflict");
  await app.press(control);
  await app.waitFor("text:Could not update setting: The setting was not saved. Try again.");
  expect(app.accessibility(control)?.checked).toBe("true");
  await app.press(control);
  await app.waitFor("text:saving");
  await app.press("text:Switch");
  await app.press("text:Finish");
  await app.waitFor("text:saved");
  expect(app.accessibility(control)?.checked).toBe("true");
  await app.press("text:Lock");
  await app.press("text:Check again");
  await app.waitUntil(() => !app.enabled(control));
  await app.press("text:Unavailable");
  await app.press("text:Check again");
  await app.waitFor("text:Computer use animations are unavailable on this device.");
  expect(app.shows(control)).toBe(false);
});
