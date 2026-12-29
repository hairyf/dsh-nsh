import { expect, open, test } from "nsh/test";

const item = "id:plugin-item-@deepseek-ai/dsh-cua";
const menu = "id:plugin-menu-@deepseek-ai/dsh-cua";
const control = "role:switch[Show operation animations]";

test("the eight desktop recommendations put the five official plugins first", async () => {
  const app = await open("./settings.fixture.tsx", {
    platform: "windows",
    width: 1140,
    height: 820,
  });
  await app.waitFor(item);
  const titles = [
    "Computer use",
    "Side Question",
    "Change requests & worktrees",
    "Voice input",
    "Read aloud",
    "DS Bot",
    "Supermesh",
    "CLI kernels",
  ];
  expect(app.texts().filter((text) => titles.includes(text) || text === "Official")).toEqual(
    titles.flatMap((title, index) => (index < 5 ? [title, "Official"] : [title])),
  );
  expect(app.shows("id:plugins-expand-adapted")).toBe(false);
  await app.press("id:plugins-filter");
  await app.press("text:Official only");
  expect(app.texts().filter((text) => titles.includes(text))).toEqual(titles.slice(0, 5));
});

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
    expect(app.shows("id:plugin-settings-@deepseek-ai/dsh-cua")).toBe(false);
    await app.press(menu);
    await app.waitFor("text:Disable");
    expect(app.shows("text:View details")).toBe(false);
    expect(app.shows("text:Remove")).toBe(false);
    await app.keyboard.press("escape");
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
  await app.waitFor("text:Computer use is enabled. The DSH host on this device has no native animator available.");
  expect(app.shows(control)).toBe(false);
});

test("Computer use can be re-enabled from its menu without showing a plus", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(menu);
  await app.press(menu);
  await app.press("text:Disable");
  await app.waitFor(`${item} >> text:Disabled`);
  await app.waitFor(menu);
  expect(app.enabled(item)).toBe(false);
  expect(app.shows("id:plugin-enable-@deepseek-ai/dsh-cua")).toBe(false);
  expect(app.shows("id:plugin-install-@deepseek-ai/dsh-cua")).toBe(false);
  await app.press(menu);
  await app.press("text:Enable");
  await app.waitUntil(() => app.enabled(item));
  await app.press(item);
  await app.waitFor(control);
});
