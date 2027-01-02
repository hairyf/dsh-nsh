import { expect, open, test } from "nsh/test";

const recent = "role:treeitem[Recent activity]";
const project = "role:treeitem[Project]";
const folder = "role:treeitem[Folder]";
const empty = "role:treeitem[Empty]";

for (const platform of ["windows", "android"] as const) {
  test("workspace archives persist per device and restore on " + platform, async () => {
    const options = {
      platform,
      width: 320,
      height: 620,
      reducedMotion: true,
      host: { params: { switchDevice: true } },
    };
    const fixture = "./workspace-list.fixture.tsx";
    const app = await open(fixture, options);
    await app.waitFor(project);
    if (platform === "windows") {
      await app.hover(project);
      await app.press("id:workspace-actions-project");
    } else await app.longPress(project);
    const archive = "text:Archive workspace";
    await app.waitFor(archive);
    expect(app.layout("text:Edit workspace")!.y).toBeLessThan(app.layout(archive)!.y);
    await app.press(archive);
    await app.waitFor(project, { state: "gone" });
    expect(app.shows("id:sidebar-session-0")).toBe(true);
    await app.press("id:switch-device");
    await app.waitFor(project);
    await app.press("id:switch-device");
    await app.waitFor(project, { state: "gone" });
    const reopened = await open(fixture, { ...options, storage: app.storage() });
    await reopened.waitFor(folder);
    await reopened.waitFor(project, { state: "gone" });
    if (platform === "windows") await reopened.rightClick(recent);
    else await reopened.longPress(recent);
    await reopened.press("text:Archived workspaces");
    await reopened.press("text:Restore Project");
    await reopened.waitFor(project);
    await reopened.press(project);
    expect(reopened.count("id:sidebar-session-0")).toBe(2);
    const restored = await open(fixture, { ...options, storage: reopened.storage() });
    await restored.waitFor(project);
    expect(restored.shows(folder)).toBe(true);
  });
}

for (const [platform, width, colorScheme, reducedMotion] of [
  ["windows", 248, "dark", false],
  ["android", 320, "light", false],
  ["ios", 390, "dark", true],
] as const) {
  test("workspace rows reverse in place on " + platform, async () => {
    const app = await open("./workspace-list.fixture.tsx", {
      platform,
      width,
      height: 780,
      colorScheme,
      reducedMotion,
      clock: {},
    });
    await app.waitFor(project);
    const clock = app.clock!;
    clock.pause();
    const settle = () => clock.runFor(reducedMotion ? 0 : 420);
    const verifyRows = () => {
      // During reveal, session rows keep their full bounds under the native clip.
      // The headers on either side must stay clear of each other throughout.
      const section = app.layout(project)!;
      const following = app.layout(folder)!;
      expect(section.y + section.height).toBeLessThanOrEqual(following.y);
      expect(following.y + following.height).toBeLessThanOrEqual(app.layout(empty)!.y);
    };
    const top = app.layout(recent)!.y;
    const belowRecent = app.layout(project)!.y;
    await app.press(recent);
    await clock.runFor(35);
    await settle();
    expect(app.layout(project)!.y).toBeLessThan(belowRecent);
    expect(app.shows("id:sidebar-session-0")).toBe(false);
    const closed = app.layout(folder)!.y;
    if (platform === "windows") await app.hover(project);
    for (const open of [true, false, true]) {
      await app.press(project);
      expect(app.accessibility(project)?.expanded).toBe(open);
      await clock.runFor(35);
      verifyRows();
      await clock.runFor(45);
      verifyRows();
    }
    await settle();
    expect(app.count("id:sidebar-session-0")).toBe(1);
    expect(app.layout(folder)!.y > closed).toBe(true);
    await app.press(folder);
    await settle();
    expect(app.shows("id:sidebar-session-3")).toBe(true);
    await app.press(empty);
    await settle();
    expect(app.count("text:No conversations yet")).toBe(1);
    await app.press(empty);
    await settle();
    expect(app.shows("text:No conversations yet")).toBe(false);
    await app.press(project);
    await clock.runFor(60);
    verifyRows();
    await settle();
    expect(app.layout(folder)!.y).toBe(closed);
    expect(app.shows("id:sidebar-session-3")).toBe(true);
    await app.press(recent);
    await clock.runFor(50);
    await app.press(recent);
    await settle();
    expect(app.count(recent)).toBe(1);
    expect(app.layout(recent)!.y).toBe(top);
    expect(app.accessibility(recent)?.expanded).toBe(false);
    clock.resume();
  });
}

test("a scrolled recent header stays reachable and resets the expanded list on collapse", async () => {
  const app = await open("./workspace-list.fixture.tsx", {
    platform: "windows",
    width: 248,
    height: 300,
    reducedMotion: false,
    clock: {},
  });
  await app.waitFor("text:Show 4 more");
  await app.press("text:Show 4 more");
  await app.clock!.runFor(420);
  await app.scroll("id:workspace-tree", 90);
  await app.waitFor("text:Show fewer");
  await app.press(recent);
  await app.clock!.runFor(420);
  expect(app.layout(recent)!.y).toBe(app.layout("id:workspace-tree")!.y);
  expect(app.layout(project)!.clipped).toBe(false);
  await app.press(recent);
  await app.clock!.runFor(420);
  expect(app.shows("text:Show 4 more")).toBe(true);
  expect(app.shows("text:Show fewer")).toBe(false);
});

test("showing more and returning to the preview are immediate with reduced motion", async () => {
  const app = await open("./workspace-list.fixture.tsx", {
    platform: "windows",
    width: 248,
    height: 780,
    reducedMotion: true,
    clock: {},
  });
  await app.waitFor("text:Show 4 more");
  app.clock!.pause();
  const before = app.layout(project)!.y;
  await app.press("text:Show 4 more");
  expect(app.layout(project)!.y).toBeGreaterThan(before);
  expect(app.layout("id:sidebar-session-8")!.clipped).toBe(false);
  await app.press("text:Show fewer");
  expect(app.layout(project)!.y).toBe(before);
  expect(app.shows("id:sidebar-session-8")).toBe(false);
  app.clock!.resume();
});

test("long history keeps offscreen sessions virtual and resets on closing either control", async () => {
  const app = await open("./workspace-list.fixture.tsx", {
    platform: "windows",
    width: 248,
    height: 520,
    reducedMotion: false,
    host: { params: { longHistory: true } },
    clock: {},
  });
  const more = "id:recent-more";
  const tree = "id:workspace-tree";
  await app.waitFor("text:Show 241 more");
  const clock = app.clock!;
  clock.pause();
  const preview = app.layout(project)!.y;
  await app.press(more);
  await clock.runFor(60);
  expect(app.count("id:sidebar-session-5")).toBe(1);
  expect(app.count("id:sidebar-session-245")).toBe(0);
  await clock.runFor(420);
  await app.scroll(tree, 10000);
  await clock.runFor(100);
  expect(app.layout("id:sidebar-session-245")?.clipped).toBe(false);
  await app.press(more);
  await clock.runFor(520);
  expect(app.layout(project)!.y).toBe(preview);
  expect(app.shows("text:Show 241 more")).toBe(true);
  await app.press(more);
  await clock.runFor(60);
  await app.press(recent);
  await clock.runFor(420);
  expect(app.layout(project)!.y).toBeLessThan(preview);
  expect(app.shows("id:sidebar-session-0")).toBe(false);
  await app.press(recent);
  await clock.runFor(420);
  expect(app.layout(project)!.y).toBe(preview);
  clock.resume();
});
