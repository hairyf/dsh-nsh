import { expect, open, test } from "nsh/test";

const toggle = "id:forge-worktree-toggle";
const branch = "id:forge-worktree-branch";
const naming = "id:forge-worktree-naming";
const field = "id:forge-worktree-name";
const confirm = "id:forge-worktree-confirm";
const fixture = "./worktree.fixture.tsx";

for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"],
  ["windows", 390, "dark"],
  ["android", 360, "light"],
] as const) {
  test("forge worktree branch picker and withdrawal " + platform + " " + width, async () => {
    const app = await open(fixture, {
      platform,
      width,
      height: 820,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor(toggle);
    expect(app.shows("text:main")).toBe(true);
    await app.press(toggle);
    await app.waitFor("text:From main");
    await app.press(branch);
    await app.waitFor("text:origin/dev");
    await app.press("text:origin/dev");
    await app.waitFor("text:From origin/dev");
    await app.press(branch);
    await app.waitFor(naming);
    await app.press(naming);
    await app.waitFor(field);
    expect(app.enabled(confirm)).toBe(false);
    const bounds = app.layout(confirm)!;
    expect(bounds.x + bounds.width <= width).toBe(true);
    await app.type(field, "sample");
    await app.press(confirm);
    await app.waitFor("text:refs/remotes/origin/dev dsh/sample");
    await app.press(toggle);
    await app.waitFor("text:Withdrawn");
    expect(app.shows("text:Idle")).toBe(true);
    expect(app.shows("text:main")).toBe(true);
  });
}

test("forge branch validation, failed reads, retry, readonly and cleanup", async () => {
  const app = await open(fixture, { platform: "windows", width: 900, height: 840 });
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitFor("text:From main");
  await app.keyboard.press("mod+shift+b");
  await app.press(branch);
  await app.waitFor("text:Branches could not be read");
  await app.press("text:Retry");
  await app.waitFor("text:release");
  await app.press(naming);
  await app.waitFor(field);
  await app.type(field, "bad name");
  await app.waitFor("text:Branch names cannot contain spaces");
  expect(app.enabled(confirm)).toBe(false);
  await app.press("text:Cancel");
  await app.press(branch);
  await app.waitFor(naming);
  await app.press(naming);
  await app.waitFor(field);
  await app.keyboard.press("mod+shift+x");
  await app.type(field, "taken");
  await app.press(confirm);
  await app.waitFor("text:A branch named dsh/taken already exists");
  expect(app.enabled(confirm)).toBe(false);
  await app.press("text:Cancel");
  await app.keyboard.press("mod+shift+r");
  await app.press(toggle);
  await app.waitFor("text:Withdrawn");
  expect(app.enabled(toggle)).toBe(false);
  await app.keyboard.press("mod+shift+d");
  await app.waitFor("text:Closed 1");
  expect(app.shows(toggle)).toBe(false);
});

test("forge reopens the cached worktree read-only until the new stream arrives", async () => {
  const app = await open(fixture, { platform: "windows", width: 390, height: 840 });
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitFor("text:From main");
  const before = app.layout(toggle)!.y;
  await app.keyboard.press("mod+shift+2");
  await app.waitFor("text:Closed 1");
  expect(app.shows(toggle)).toBe(false);
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("text:From main");
  expect(app.layout(toggle)!.y).toBe(before);
  expect(app.enabled(toggle)).toBe(false);
  expect(app.enabled(branch)).toBe(false);
  await app.keyboard.press("mod+shift+3");
  await app.waitUntil(() => app.enabled(toggle));
  await app.keyboard.press("mod+shift+c");
  await app.waitFor("text:Creating the worktree");
  await app.keyboard.press("mod+shift+2");
  await app.waitFor("text:Closed 2");
  await app.keyboard.press("mod+shift+1");
  await app.waitFor("text:Creating the worktree");
  await app.keyboard.press("mod+shift+m");
  await app.keyboard.press("mod+shift+3");
  await app.waitFor("text:The worktree is unavailable");
  expect(app.shows("text:Creating the worktree")).toBe(false);
});

test("forge pending write cannot clear the new session's send lock", async () => {
  const app = await open(fixture, { platform: "windows", width: 900, height: 840 });
  await app.waitFor(toggle);
  await app.keyboard.press("mod+shift+w");
  await app.press(toggle);
  await app.waitFor("text:Sending");
  await app.keyboard.press("mod+shift+s");
  await app.waitFor("text:Closed 1");
  await app.keyboard.press("mod+shift+u");
  await app.waitFor("text:refs/heads/main null");
  expect(app.shows("text:Sending")).toBe(true);
  await app.keyboard.press("mod+shift+d");
  await app.waitFor("text:Closed 2");
  expect(app.shows("text:Sending")).toBe(true);
});

test("forge failed and disposed writes release their own send lock", async () => {
  const app = await open(fixture, { platform: "windows", width: 900, height: 840 });
  await app.waitFor(toggle);
  await app.keyboard.press("mod+shift+f");
  await app.press(toggle);
  await app.waitFor("text:This Session has started, so it can no longer use a worktree");
  expect(app.shows("text:Idle")).toBe(true);
  await app.keyboard.press("mod+shift+w");
  await app.press(toggle);
  await app.waitFor("text:Sending");
  await app.keyboard.press("mod+shift+d");
  await app.waitFor("text:Closed 1");
  expect(app.shows("text:Idle")).toBe(true);
});

test("forge stop, rename and retry, restore after an error", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 390,
    height: 850,
    colorScheme: "dark",
  });
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitFor("text:From main");
  await app.keyboard.press("mod+shift+c");
  await app.waitFor("text:Creating the worktree");
  await app.press("text:More details");
  await app.waitFor("text:origin/main");
  await app.press("text:Cancel");
  await app.waitFor("text:Worktree creation stopped");
  await app.press("text:Retry");
  await app.waitFor("text:Creating the worktree");
  await app.keyboard.press("mod+shift+n");
  await app.waitFor("text:Conflict");
  await app.press("text:Rename");
  await app.waitFor(field);
  await app.type(field, "-again");
  await app.press(confirm);
  await app.waitFor("text:Creating the worktree");
  await app.keyboard.press("mod+shift+m");
  await app.waitFor("text:The worktree is unavailable");
  await app.keyboard.press("mod+shift+f");
  await app.press("text:Restore worktree");
  await app.waitFor("text:Restore unavailable");
  await app.press("text:Restore worktree");
  await app.waitFor("text:Worktree restored");
  expect(app.shows("text:The worktree is unavailable")).toBe(false);
});

test("forge archive cleanup stays quiet when scheduled and warns on failure", async () => {
  const app = await open(fixture, { platform: "windows", width: 1200, height: 800 });
  await app.waitFor(toggle);
  await app.keyboard.press("mod+shift+a");
  await app.waitFor("text:Cleanup removed");
  expect(app.texts("id:worktree-result").join("")).toBe("");
  await app.keyboard.press("mod+shift+a");
  await app.keyboard.press("mod+shift+f");
  await app.keyboard.press("mod+shift+a");
  await app.waitFor("text:Cleanup failed");
  await app.waitFor(
    "text:Archived; worktree cleanup failed. The branch is retained. Check the worktree.",
  );
});

test("forge archive retention resubmits with the latest revision", async () => {
  const app = await open(fixture, { platform: "windows", width: 390, height: 850 });
  const save = "id:forge-worktree-save";
  await app.keyboard.press("mod+shift+o");
  await app.waitFor(save);
  expect(app.enabled(save)).toBe(false);
  await app.press("id:forge-worktree-retain");
  await app.keyboard.press("mod+shift+f");
  await app.press(save);
  await app.waitFor(
    "text:The deployment did not accept these values; they were left for you to correct.",
  );
  await app.press(save);
  await app.waitFor("text:Saved revision 3");
  expect(app.enabled(save)).toBe(false);
});
