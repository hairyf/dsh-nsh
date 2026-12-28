import { expect, open, test } from "nsh/test";

const github = "id:forge-settings-github";
const gitlab = "id:forge-settings-gitlab";
const input = "id:forge-host-input";
const add = "id:forge-host-add";
const save = "id:forge-host-save";
const back = "id:forge-settings-back";

test("component status moves below the title in compact windows and back beside the switch", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 1122, height: 1000, reducedMotion: true });
  await app.waitFor(github);
  const toggle = "id:plugin-switch-forge-github";
  await app.press(toggle);
  await app.waitFor(github, { state: "gone" });
  await app.keyboard.press("mod+shift+b");
  await app.waitFor("id:forge-settings-worktree");
  for (const width of [840, 899, 900, 390, 1122]) {
    await app.setViewport(width, 1000);
    expect(app.count("text:Off")).toBe(1);
    const status = app.layout("text:Off")!;
    const control = app.layout(toggle)!;
    expect(control.clipped).toBe(false);
    expect(status.clipped).toBe(false);
    if (width < 900) {
      expect(status.y >= control.y + control.height).toBe(true);
    } else {
      expect(status.x + status.width < control.x).toBe(true);
      expect(Math.abs(status.y + status.height / 2 - control.y - control.height / 2) <= 1).toBe(true);
    }
  }
});

test("all eight component switches remain reachable when a provider is disabled", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 390, height: 820 });
  const toggle = "id:plugin-switch-forge-github";
  await app.waitFor(github);
  expect(app.count("role:switch")).toBe(8);
  await app.press(toggle);
  await app.waitFor(github, { state: "gone" });
  expect(app.accessibility(toggle)?.checked).toBe("false");
  expect(app.shows(input)).toBe(false);
  await app.press(toggle);
  await app.waitFor(github);
  expect(app.accessibility(toggle)?.checked).toBe("true");
  await app.press(github);
  await app.waitFor(input);
  await app.press(back);
  await app.waitFor(toggle);
});

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"], ["windows", 390, "dark"], ["android", 360, "light"],
] as const) {
  test("forge hosts " + platform + " " + width + " opens, stages and discards per provider", async () => {
    const app = await open("./settings.fixture.tsx", { platform, width, height: 820, colorScheme, reducedMotion: true });
    expect(app.shows("id:forge-settings-worktree")).toBe(false);
    await app.press(gitlab);
    await app.waitFor("text:Signed in");
    expect(app.shows("text:glab auth login --hostname gitlab.com")).toBe(true);
    expect(app.enabled(save)).toBe(false);
    await app.press("role:button[Remove auto.example.test]");
    await app.waitFor("text:Added because glab is signed in to it. It leaves this list after you sign out in a terminal.");
    await app.press("role:button[Remove gitlab.com]");
    await app.waitFor("text:Keep at least one host");
    const bounds = app.layout(add)!;
    expect(bounds.x + bounds.width <= width).toBe(true);
    await app.type(input, "https://GitLab.example.test:8443/review/1");
    await app.press(add);
    await app.waitFor("text:gitlab.example.test:8443");
    expect(app.shows("text:Not saved")).toBe(true);
    expect(app.enabled(save)).toBe(true);
    await app.press("role:button[Remove gitlab.com]");
    expect(app.shows("text:gitlab.com")).toBe(false);
    await app.press(back);
    await app.press(gitlab);
    await app.waitFor("text:gitlab.com");
    expect(app.shows("text:gitlab.example.test:8443")).toBe(false);
    await app.press(back);
    await app.press(github);
    await app.waitFor("text:The gh command was not found. Install GitHub CLI and sign in first.");
    await app.press("role:button[Check sign-in again]");
    await app.press(back);
    await app.press(back);
    await app.waitFor("text:Closed");
  });
}

test("forge providers validate hosts, retain drafts on conflicts, save with a new revision and release disabled rows", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 900, height: 900 });
  await app.press(github);
  await app.waitFor(input);
  for (const [value, message] of [
    ["git hub", "Enter a host name such as github.example.com"],
    ["GitHub.COM", "github.com is already in the list"],
    ["https://gitlab.com/team/app", "The GitLab component already uses gitlab.com"],
  ]) {
    await app.type(input, value);
    await app.press(add);
    await app.waitFor("text:" + message);
    expect(app.enabled(save)).toBe(false);
    await app.press(back);
    await app.press(github);
    await app.waitFor(input);
  }
  await app.type(input, "ssh://git@corp.example.test/team/app.git");
  await app.keyboard.press("enter");
  await app.waitFor("text:corp.example.test");
  await app.keyboard.press("mod+shift+c");
  await app.press(save);
  await app.waitFor("text:The deployment did not accept these values. They were left for you to correct.");
  expect(app.shows("text:corp.example.test")).toBe(true);
  await app.press(save);
  await app.waitFor("text:Saving…");
  expect(app.enabled(save)).toBe(false);
  await app.keyboard.press("mod+shift+s");
  await app.waitFor("text:Signed in");
  expect(app.enabled(save)).toBe(false);
  await app.keyboard.press("mod+shift+g");
  await app.waitFor(gitlab);
  expect(app.shows(github)).toBe(false);
  expect(app.shows(input)).toBe(false);
  await app.keyboard.press("mod+shift+g");
  await app.press(github);
  await app.waitFor("text:corp.example.test");
  await app.keyboard.press("mod+shift+f");
  expect(app.shows(github)).toBe(false);
  expect(app.shows(gitlab)).toBe(false);
  expect(app.shows(input)).toBe(false);
});

test("forge host retry and independently activated worktree preferences", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 900, height: 900 });
  await app.keyboard.press("mod+shift+u");
  await app.press(github);
  await app.waitFor("text:Host settings are unavailable.");
  expect(app.shows(input)).toBe(false);
  await app.press("text:Retry");
  await app.waitFor(input);
  await app.keyboard.press("mod+shift+b");
  await app.keyboard.press("mod+shift+f");
  await app.waitFor("id:forge-settings-worktree");
  expect(app.shows(github)).toBe(false);
  expect(app.shows(gitlab)).toBe(false);
  await app.press("id:forge-settings-worktree");
  await app.waitFor("id:forge-worktree-retain");
  await app.keyboard.press("mod+shift+b");
  expect(app.shows("id:forge-worktree-retain")).toBe(false);
});

test("forge session and bundle deactivation release open forms and hide inactive settings", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 900, height: 900 });
  await app.press(gitlab);
  await app.waitFor(input);
  await app.keyboard.press("mod+shift+j");
  expect(app.shows(input)).toBe(false);
  expect(app.shows("id:plugin-switch-forge-session")).toBe(true);
  await app.keyboard.press("mod+shift+b");
  await app.waitFor("id:forge-settings-worktree");
  expect(app.shows(github)).toBe(false);
  expect(app.shows(gitlab)).toBe(false);
  await app.keyboard.press("mod+shift+j");
  await app.press(gitlab);
  await app.waitFor(input);
  await app.type(input, "staged.example.test");
  await app.press(add);
  await app.keyboard.press("mod+shift+h");
  expect(app.shows("id:app-forge-page")).toBe(false);
  await app.keyboard.press("mod+shift+h");
  await app.waitFor(gitlab);
  await app.press(gitlab);
  await app.waitFor(input);
  expect(app.shows("text:staged.example.test")).toBe(false);
});

test("forge device switch discards the previous edit and read-only profiles still allow rechecks", async () => {
  const app = await open("./settings.fixture.tsx", { platform: "windows", width: 900, height: 900 });
  await app.press(github);
  await app.waitFor(input);
  await app.type(input, "other.test");
  await app.press(add);
  await app.press(save);
  await app.waitFor("text:Saving…");
  await app.keyboard.press("mod+shift+d");
  await app.waitFor(gitlab);
  await app.keyboard.press("mod+shift+l");
  await app.press(gitlab);
  await app.waitFor("text:This deployment stores settings read-only.");
  await app.keyboard.press("mod+shift+s");
  expect(app.shows("text:other.test")).toBe(false);
  expect(app.enabled(add)).toBe(false);
  expect(app.enabled("role:button[Check sign-in again]")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitFor(gitlab);
});
