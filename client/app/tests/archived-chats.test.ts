import { expect, open, test } from "nsh/test";

async function settings(
  platform: "windows" | "android",
  width: number,
  params: Record<string, boolean> = {},
) {
  const app = await open("./archive.fixture.tsx", {
    platform,
    width,
    height: 940,
    colorScheme: width === 390 ? "light" : "dark",
    reducedMotion: true,
    host: { params: { archiveSettings: true, ...params } },
  });
  const compact = width < 900;
  await app.waitFor("id:app-composer-input");
  if (compact) await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-settings");
  await app.type(compact ? "id:settings-search" : "id:settings-sidebar-search", "archived");
  await app.press(compact ? "id:settings-entry-archive" : "id:settings-nav-archive");
  await app.waitFor("id:app-settings-archive-page");
  return app;
}

for (const [platform, width] of [
  ["windows", 1400],
  ["windows", 500],
  ["android", 390],
] as const) {
  test(
    platform +
      " " +
      width +
      ": archived chats group by project and support sorting, filtering and restore",
    async () => {
      const app = await settings(platform, width);
      await app.waitFor("id:archive-row-z");
      expect(app.shows("id:archive-row-blank")).toBe(false);
      expect(app.shows("id:archive-row-0")).toBe(false);
      expect(app.shows("id:archive-open-z")).toBe(platform === "windows");
      const top = (id: string) => app.layout("id:archive-row-" + id)!.y;
      expect(top("z") < top("a")).toBe(true);
      const project = app.layout("id:archive-project")!;
      expect(project.x + project.width <= width).toBe(true);
      const date = app.layout("id:archive-date-z")!;
      const restore = app.layout("id:archive-restore-z")!;
      expect(date.x + date.width <= restore.x || date.y + date.height <= restore.y).toBe(true);
      expect(restore.x + restore.width <= width).toBe(true);
      await app.press("label:Sort by");
      await app.press("text:Created time");
      await app.waitUntil(() => top("a") < top("z"));
      await app.press("label:Sort by");
      await app.press("text:Alphabetical");
      await app.waitUntil(() => top("a") < top("other"));
      await app.press("label:All projects");
      await app.press("role:option[Ungrouped]");
      await app.waitFor("id:archive-row-a", { state: "gone" });
      await app.press("id:archive-restore-other");
      await app.waitFor("id:archive-row-other", { state: "gone" });
      await app.waitFor("id:archive-row-a");
      await app.type("id:archive-search", "/ELSEWHERE");
      await app.waitFor("id:archive-row-z", { state: "gone" });
      expect(app.shows("id:archive-row-a")).toBe(true);
      await app.type("id:archive-search", "missing");
      await app.waitFor("text:No matching chats");
      if (width < 900) {
        await app.press("id:compact-page-back");
        await app.waitFor("id:settings-entry-display");
      }
    },
  );
}

test("both archive filters remain anchored after scrolling the results", async () => {
  const app = await settings("windows", 1100);
  await app.waitFor("id:archive-row-z");
  await app.setViewport(1100, 480);
  const toolbar = app.layout("id:archive-toolbar")!;
  const before = app.layout("id:archive-row-z")!.y;
  await app.scroll("id:app-settings-archive-page", 160);
  expect(app.layout("id:archive-row-z")!.y).toBeLessThan(before);
  expect(app.layout("id:archive-toolbar")).toEqual(toolbar);
  await app.press("label:Sort by");
  await app.press("text:Created time");
  await app.press("label:All projects");
  await app.press("role:option[Ungrouped]");
  await app.waitFor("id:archive-row-other");
});

test("archive retries loading and project deletion includes search-hidden rows only after confirmation", async () => {
  const app = await settings("windows", 1400, { archiveRetry: true });
  await app.waitFor("id:archive-retry");
  await app.press("id:archive-retry");
  await app.waitFor("id:archive-retry", { state: "gone" });
  await app.press("id:archive-open-z");
  await app.waitFor("text:Failed to open directory");
  await app.press("id:archive-delete-z");
  await app.waitFor("text:Delete archived chat?");
  await app.press("label:Cancel");
  expect(app.shows("id:archive-row-z")).toBe(true);
  await app.type("id:archive-search", "ZEB");
  await app.waitFor("id:archive-row-a", { state: "gone" });
  await app.press("id:archive-menu-project-alpha");
  await app.press("text:Delete all chats in project");
  await app.waitFor(
    'text:This will permanently delete 2 locally archived chats in "Alpha project".',
  );
  await app.press("label:Delete");
  await app.waitFor("text:No matching chats");
  await app.press("id:archive-delete-all");
  await app.waitFor("text:Delete all archived chats?");
  await app.press("label:Delete");
  await app.waitFor("id:archive-delete-all", { state: "gone" });
});

test("delete a single archived chat and cancel deleting the remaining archive", async () => {
  const app = await settings("windows", 1400);
  await app.waitFor("id:archive-delete-a");
  await app.press("id:archive-delete-a");
  await app.waitFor("text:Delete archived chat?");
  await app.press("label:Delete");
  await app.waitFor("id:archive-row-a", { state: "gone" });
  await app.press("id:archive-delete-all");
  await app.waitFor("text:Delete all archived chats?");
  await app.keyboard.press("escape");
  await app.waitFor("text:Delete all archived chats?", { state: "gone" });
  expect(app.shows("id:archive-row-z")).toBe(true);
  expect(app.shows("id:archive-row-other")).toBe(true);
  await app.press("id:archive-delete-all");
  await app.press("label:Delete");
  await app.waitFor("text:No archived chats");
});

test("an older runtime hides delete controls until a capability check succeeds", async () => {
  const app = await settings("windows", 1400, { archiveUnsupported: true });
  await app.waitFor("text:Check again");
  expect(app.texts("id:archive-feedback").join("")).toContain("Update DSH NSH");
  expect(app.shows("id:archive-delete-all")).toBe(false);
  expect(app.shows("id:archive-delete-a")).toBe(false);
  expect(app.shows("id:archive-menu-project-alpha")).toBe(false);
  expect(app.shows("id:archive-restore-a")).toBe(true);
  await app.press("id:archive-retry");
  await app.waitFor("id:archive-delete-a");
  expect(app.shows("id:archive-feedback")).toBe(false);
  expect(app.shows("id:archive-row-z")).toBe(true);
});

test("partial deletion explains an active writer and reconfirms only the remaining chat", async () => {
  const app = await settings("windows", 1400, { archivePartial: true });
  await app.waitFor("id:archive-delete-all");
  await app.press("id:archive-delete-all");
  await app.press("label:Delete");
  await app.waitFor("id:archive-retry");
  expect(app.texts("id:archive-feedback").join("")).toContain("Close the window or terminal");
  expect(app.shows("id:archive-row-z")).toBe(false);
  expect(app.shows("id:archive-row-other")).toBe(false);
  await app.press("id:archive-retry");
  await app.waitFor("text:Delete archived chat?");
  await app.press("label:Cancel");
  await app.waitFor("id:archive-row-a");
  await app.press("id:archive-delete-a");
  await app.press("label:Delete");
  await app.waitFor("text:No archived chats");
});
