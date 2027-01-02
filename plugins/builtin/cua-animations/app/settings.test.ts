import { expect, open, test } from "nsh/test";

const item = "id:plugin-item-@deepseek-ai/dsh-cua";
const toggle = "id:plugin-enabled-@deepseek-ai/dsh-cua";
const control = "role:switch[Show operation animations]";

test("official plugins follow Web sections outside recommendations", async () => {
  const app = await open("./settings.fixture.tsx", {
    platform: "windows",
    width: 1140,
    height: 820,
  });
  await app.waitFor(item);
  expect(app.texts().includes("Official")).toBe(false);
  const titles = [
    "Recommended plugins",
    "DS Bot",
    "Supermesh",
    "CLI kernels",
    "Official extensions",
    "Computer use",
    "Side Question",
    "Experimental",
    "Voice input",
    "Read aloud",
    "Change requests & worktrees",
  ];
  expect(app.texts().filter((text) => titles.includes(text))).toEqual(titles);
  expect(app.shows("id:plugin-item-@deepseek-ai/dsh-web-app")).toBe(false);
  await app.press("id:plugins-filter");
  await app.press("text:Official only");
  expect(app.texts().filter((text) => titles.includes(text))).toEqual(titles.slice(4));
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
    expect(app.shows("id:plugin-menu-@deepseek-ai/dsh-cua")).toBe(false);
    expect(app.accessibility(toggle)?.checked).toBe("true");
    await app.press(item);
    await app.waitFor(control);
    expect(app.accessibility(control)?.checked).toBe("true");
    expect(app.shows("id:plugin-details-settings")).toBe(false);
    const bounds = app.layout(control)!;
    const row = app.layout("id:cua-animation-row")!;
    const copy = app.layout("id:cua-animation-copy")!;
    expect(copy.y - row.y).toBe(16);
    expect(row.y + row.height - copy.y - copy.height).toBe(16);
    expect(Math.abs(bounds.y + bounds.height / 2 - row.y - row.height / 2)).toBeLessThan(1);
    const action = app.layout("id:plugin-details-toggle")!;
    expect(action.x).toBeGreaterThan(width / 2);
    expect(action.y + action.height).toBeLessThan(bounds.y);
    expect(bounds.x + bounds.width <= width).toBe(true);
    await app.press(control);
    await app.waitFor("text:saving");
    expect(app.enabled(control)).toBe(false);
    await app.press("text:Finish");
    await app.waitUntil(() => app.accessibility(control)?.checked === "false");
    await app.press("id:plugin-details-back");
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

test("Computer use can be re-enabled from its switch without showing a plus", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitUntil(() => app.accessibility(toggle)?.checked === "false");
  expect(app.enabled(item)).toBe(true);
  expect(app.shows(`${item} >> text:Disabled`)).toBe(false);
  expect(app.shows("id:plugin-install-@deepseek-ai/dsh-cua")).toBe(false);
  await app.press(item);
  expect(app.shows(control)).toBe(false);
  expect(app.count("role:switch")).toBe(0);
  await app.press("id:plugin-details-toggle");
  await app.waitFor(control);
});
