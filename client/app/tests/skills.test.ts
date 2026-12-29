import { expect, open, test } from "nsh/test";

for (const [platform, width, fontScale] of [["android", 300, 1], ["ios", 360, 1.4], ["windows", 1020, 1]] as const) {
  test("library tabs and skill actions fit the available width on " + platform, async () => {
    const app = await open("./skills.fixture.tsx", { platform, width, height: 900, fontScale, reducedMotion: true });
    await app.press("id:library-tab-skills");
    await app.waitFor("id:skills-create");
    for (const id of ["library-tab-connectors", "skills-repository", "skills-create"]) {
      const action = app.layout("id:" + id)!;
      expect(action.x + action.width <= width - 16).toBe(true);
    }
    const repository = app.layout("id:skills-repository")!;
    const create = app.layout("id:skills-create")!;
    expect(create.y >= repository.y + repository.height).toBe(platform !== "windows");
  });
}

for (const width of [1531, 390]) {
  test("classic sidebar keeps plugin and skill layouts aligned at " + width, async () => {
    const app = await open("./mode-plugins.fixture.tsx", {
      platform: "windows",
      width,
      height: 802,
      colorScheme: "dark",
      reducedMotion: true,
    });
    await app.press("id:ready");
    await app.waitFor("id:app-composer-input");
    if (width === 1531) {
      await app.type("id:app-composer-input", "Keep my workspace draft");
    }
    if (width === 390) await app.press("id:chat-open-drawer");
    await app.waitFor("id:app-nav-plugins");
    await app.press("id:app-nav-plugins");
    await app.waitFor("id:plugins-page");
    await app.press("id:plugins-tab-installed");
    await app.waitFor("id:plugin-card-sample-mode");
    const frame = (id: string) => app.layout("id:" + id)!;
    const right = (id: string) => frame(id).x + frame(id).width;
    const leftEdge = frame("library-tabs").x;
    const rightEdge = right("library-tabs");
    const bounds = (id: string) => {
      expect(Math.abs(frame(id).x - leftEdge)).toBeLessThan(1);
      expect(Math.abs(right(id) - rightEdge)).toBeLessThan(1);
    };
    if (width === 1531) expect(frame("library-tabs").width).toBe(960);
    bounds("plugins-page-content");
    bounds("plugins-search-row");
    const y = frame("plugins-search").y;
    const tab = frame("plugins-tab-market");
    const plugin = frame("plugin-card-sample-mode");
    expect(Math.abs(right("plugins-manual-install") - rightEdge)).toBeLessThan(1);
    await app.press("id:library-tab-skills");
    await app.waitFor("id:skill-Review-card");
    bounds("library-skills-page-content");
    bounds("skills-search-row");
    expect(frame("skills-tab-installed").y).toBe(tab.y);
    expect(frame("skills-tab-installed").x).toBe(tab.x);
    if (width === 1531) expect(frame("skills-search").y).toBe(y);
    expect(frame("skills-search").y > frame("skills-create").y).toBe(true);
    expect(Math.abs(right("skills-import") - rightEdge)).toBeLessThan(1);
    expect(frame("skills-refresh").x >= right("skills-search-field")).toBe(true);
    expect(right("skills-refresh") <= frame("skills-import").x).toBe(true);
    const first = frame("skill-Review-card");
    const last = frame("skill-Writing-card");
    expect(first.x).toBe(plugin.x);
    expect(first.width).toBe(plugin.width);
    expect(Math.abs(right("skill-Writing-card") - rightEdge)).toBeLessThan(1);
    if (width === 1531) {
      expect(first.y).toBe(last.y);
      expect(last.x - first.x - first.width).toBe(20);
    } else {
      expect(first.x).toBe(last.x);
      expect(first.y < last.y).toBe(true);
    }
    await app.press("id:skills-refresh");
    await app.waitFor("id:skill-Review-card");
    await app.press("id:library-tab-plugins");
    await app.waitFor("id:plugins-page");
    await app.press("id:library-tab-skills");
    await app.waitFor("id:skills-create");
    await app.press("id:skills-create");
    await app.waitFor("id:app-composer-input");
    expect(app.value("id:app-composer-input")).toBe("/skill-creator ");
    expect(app.shows("id:skills-dialog")).toBe(false);
    if (width === 1531) {
      await app.press("id:app-nav-chats");
      expect(app.value("id:app-composer-input")).toBe("Keep my workspace draft");
    }
  });
}

for (const [platform, width, colorScheme] of [
  ["windows", 1440, "dark"],
  ["windows", 390, "light"],
  ["ios", 390, "dark"],
  ["android", 360, "light"],
] as const) {
  test("switch between plugins and skills on " + platform + " " + width, async () => {
    const app = await open("./plugin-settings.fixture.tsx", {
      platform,
      width,
      height: 900,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor("id:plugins-search");
    await app.type("id:plugins-search", "test");
    const skills = "id:library-tab-skills";
    const position = app.layout(skills)!;
    await app.press(skills);
    await app.waitFor("id:skills-search");
    expect(app.shows("id:plugins-search")).toBe(false);
    expect(app.shows("id:library-skills-page")).toBe(true);
    expect(app.layout(skills)!.x).toBe(position.x);
    expect(app.layout(skills)!.y).toBe(position.y);
    await app.press("id:skills-tab-market");
    await app.waitFor("id:skills-sources");
    expect(app.layout("id:skills-sources")?.clipped).toBe(false);
    await app.press("id:library-tab-plugins");
    await app.waitFor("id:plugins-search");
    expect(app.value("id:plugins-search")).toBe("test");
    expect(app.shows("id:skills-search")).toBe(false);
  });
}

for (const [platform, width, colorScheme] of [
  ["windows", 1440, "dark"],
  ["windows", 390, "light"],
  ["ios", 390, "dark"],
  ["android", 360, "light"],
] as const) {
  test("skills library on " + platform + " " + width, async () => {
    const app = await open("./skills.fixture.tsx", {
      platform,
      width,
      height: 900,
      colorScheme,
      reducedMotion: true,
    });
    await app.press("id:library-tab-skills");
    await app.waitFor("id:skill-Git Review");
    await app.press("id:skill-Git Review");
    await app.waitFor("id:skills-dialog");
    await app.waitFor("id:skill-readme");
    const detail = app.texts("id:skills-dialog").join(" ");
    expect(detail.includes("/home/me/skills")).toBe(false);
    expect(detail.includes("Frontmatter only")).toBe(false);
    expect(detail.includes("description:")).toBe(false);
    expect(detail.includes("Check the changed files.")).toBe(true);
    expect(app.texts("id:skill-summary").join("")).toBe("Review pull requests");
    await app.press("id:skills-cancel");
    await app.waitFor("id:skills-dialog", { state: "gone" });
    await app.press("id:skills-tab-market");
    const install = "id:skill-install-notes";
    await app.waitFor(install);
    for (const id of [
      "skills-refresh",
      "skills-search",
      "skills-sources",
      "skill-install-notes",
      "skills-tab-market",
    ]) {
      expect(app.layout("id:" + id)?.clipped).toBe(false);
    }
    await app.press("id:skills-sources");
    await app.waitFor("id:skill-source-url-main");
    await app.press("id:skills-submit");
    await app.waitFor("id:skills-dialog", { state: "gone" });
    await app.press("id:market-skill-notes");
    await app.waitFor("id:skill-dialog-retry");
    expect(app.enabled("id:skills-submit")).toBe(true);
    await app.press("id:skill-dialog-retry");
    await app.waitFor("id:skill-readme");
    const market = app.texts("id:skill-readme").join(" ");
    expect(market.includes("Frontmatter only")).toBe(false);
    expect(market.includes("name: changelog-writer")).toBe(false);
    expect(market.includes("Review commits before publishing.")).toBe(true);
    expect(app.enabled("id:skills-submit")).toBe(true);
    await app.press("id:skills-cancel");
    await app.waitFor("id:skills-dialog", { state: "gone" });
    await app.press(install);
    await app.waitFor("id:skill-install-notes >> text:Installed");
    expect(app.enabled(install)).toBe(false);
    await app.press("id:skills-tab-installed");
    await app.waitFor("id:skill-changelog-writer");
    await app.type("id:skills-search", "git");
    await app.waitFor("id:skill-changelog-writer", { state: "gone" });
    expect(app.shows("id:skill-Git Review")).toBe(true);
  });
}

test("toggle a shared skill by path and manage only removable selections", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    reducedMotion: true,
  });
  await app.press("id:library-tab-skills");
  await app.waitFor("text:Personal");
  await app.waitFor("text:System");
  const shared = "id:skill-enabled-Document review";
  await app.press(shared);
  await app.waitFor(shared);
  expect(app.accessibility(shared)?.checked).toBe("false");
  expect(app.layout(shared)!.x < app.layout("id:skill-menu-Document review")!.x).toBe(true);
  await app.press("id:skill-menu-Document review");
  await app.waitFor("text:View details");
  expect(app.shows("text:Uninstall")).toBe(false);
  await app.keyboard.press("escape");
  await app.press("id:skills-tab-repositories");
  await app.waitFor("text:No imported repositories");
  await app.press("id:skills-repository");
  await app.waitFor("id:skill-repository-url");
  expect(app.layout("id:skills-dialog")!.height).toBeLessThan(260);
  await app.type(
    "id:skill-repository-url",
    "https://github.com/example_team/deepseek-harness-desktop",
  );
  await app.press("id:skills-submit");
  await app.waitFor("id:skill-from-repository");
  await app.waitFor("text:Example Team / Deepseek Harness Desktop");
  await app.type("id:skills-search", "deepseek-harness");
  expect(app.shows("id:skill-from-repository")).toBe(true);
  await app.press("id:skills-tab-installed");
  await app.waitFor("id:skills-select");
  await app.press("id:skills-select");
  await app.press("id:skill-select-Document review");
  expect(app.enabled("id:skills-bulk-remove")).toBe(false);
  expect(app.enabled("id:skills-bulk-enable")).toBe(true);
  await app.press("id:skill-select-Document review");
  await app.press("id:skill-select-Release notes");
  await app.press("id:skill-select-from-repository");
  expect(app.shows("id:skill-select-Debug shell")).toBe(false);
  await app.press("id:skills-bulk-remove");
  await app.waitFor("text:Confirm uninstall");
  await app.press("id:skills-bulk-remove");
  await app.waitFor("id:skills-select");
  expect(app.shows("id:skill-Release notes")).toBe(false);
  expect(app.shows("id:skill-from-repository")).toBe(false);
  expect(app.shows("id:skill-Git Review")).toBe(true);
});

test("repository import reports bytes and percentage, then preserves the URL for retry", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    reducedMotion: true,
  });
  const url = "https://github.com/example/retry";
  await app.press("id:library-tab-skills");
  await app.press("id:skills-tab-repositories");
  await app.press("id:skills-repository");
  await app.waitFor("id:skill-repository-url");
  await app.type("id:skill-repository-url", url);
  await app.press("id:skills-submit");
  await app.waitFor("id:skill-import-progress");
  const progress = () => app.texts("id:skill-import-progress").join(" ");
  await app.waitUntil(() => progress().includes("2 KB"));
  expect(progress().includes("%")).toBe(false);
  // Busy buttons keep keyboard focus but ignore a second press.
  await app.press("id:skills-submit");
  await app.waitUntil(() => progress().includes("50%"));
  await app.waitFor("text:Download interrupted", { timeout: 5000 });
  await app.waitFor("id:skills-submit >> text:Retry");
  expect(app.value("id:skill-repository-url")).toBe(url);
  expect(app.enabled("id:skills-submit")).toBe(true);
  await app.press("id:skills-submit");
  await app.waitFor("id:skill-from-repository");
  expect(app.shows("id:skills-dialog")).toBe(false);
});

test("repository removal includes disabled skills hidden by a search", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 390,
    height: 900,
    reducedMotion: true,
  });
  const url = "https://github.com/backnotprop/pstack";
  await app.press("id:library-tab-skills");
  await app.press("id:skills-tab-repositories");
  await app.press("id:skills-repository");
  await app.waitFor("id:skill-repository-url");
  await app.type(
    "id:skill-repository-url",
    "https://github.com/Backnotprop/Pstack/tree/main/first",
  );
  await app.press("id:skills-submit");
  await app.waitFor("id:skill-inactive-member");
  expect(app.count("text:Backnotprop / Pstack")).toBe(1);
  expect(app.accessibility("id:skill-enabled-inactive-member")?.checked).toBe("false");
  expect(app.layout("id:skill-repository-open-" + url)?.clipped).toBe(false);
  await app.type("id:skills-search", "from-repository");
  await app.waitFor("id:skill-inactive-member", { state: "gone" });
  await app.press("id:skill-repository-remove-" + url);
  await app.waitFor("id:skill-repository-members");
  const members = app.texts("id:skill-repository-members").join("");
  expect(members.includes("from-repository")).toBe(true);
  expect(members.includes("inactive-member")).toBe(true);
  await app.press("id:skills-submit");
  await app.waitFor("id:skills-dialog", { state: "gone" });
  await app.press("id:skills-tab-installed");
  await app.waitFor("id:skill-Git Review");
  expect(app.shows("id:skill-from-repository")).toBe(false);
  expect(app.shows("id:skill-inactive-member")).toBe(false);
});

test("retry system skills without hiding personal skills or clearing search", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    reducedMotion: true,
  });
  await app.keyboard.press("mod+shift+2");
  await app.press("id:library-tab-skills");
  await app.waitFor("id:skills-retry-system");
  expect(app.shows("text:System")).toBe(true);
  expect(app.shows("text:Could not load system skills. Try again.")).toBe(true);
  expect(app.shows("id:skill-Git Review")).toBe(true);
  await app.type("id:skills-search", "debug");
  expect(app.shows("id:skills-retry-system")).toBe(true);
  await app.press("id:skills-retry-system");
  await app.waitFor("id:skill-Debug shell");
  expect(app.value("id:skills-search")).toBe("debug");
  expect(app.shows("id:skills-retry-system")).toBe(false);
});

test("skill sections initially show eight and expand independently", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 1000,
    reducedMotion: true,
  });
  await app.keyboard.press("mod+shift+1");
  await app.press("id:library-tab-skills");
  await app.waitFor("id:skills-expand-personal");
  expect(app.shows("id:skill-user-tool-7")).toBe(true);
  expect(app.shows("id:skill-user-tool-8")).toBe(false);
  await app.press("id:skills-expand-personal");
  await app.waitFor("id:skill-user-tool-9");
  expect(app.shows("id:skill-host-tool-9")).toBe(false);
  await app.press("id:skills-expand-personal");
  await app.type("id:skills-search", "tool");
  await app.waitFor("id:skill-user-tool-9");
  await app.waitFor("id:skill-host-tool-9");
  expect(app.shows("id:skills-expand-personal")).toBe(false);
});

test("market loads eight skills per source and retries only the failed page", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 1200,
    reducedMotion: true,
  });
  await app.keyboard.press("mod+shift+1");
  await app.press("id:library-tab-skills");
  await app.press("id:skills-tab-market");
  const more = "id:skills-more-market-main";
  const extra = "id:skills-more-market-extra";
  await app.waitFor(more + " >> text:Load more");
  await app.waitFor(extra + " >> text:Retry");
  expect(app.shows("id:market-skill-addon-7")).toBe(true);
  expect(app.shows("id:market-skill-addon-8")).toBe(false);
  await app.press(extra);
  await app.waitFor("id:market-skill-extra-tool");
  expect(app.shows(extra)).toBe(false);
  await app.press(more);
  expect(app.enabled(more)).toBe(false);
  await app.waitFor(more + " >> text:Retry");
  expect(app.shows("id:market-skill-addon-7")).toBe(true);
  await app.press(more);
  await app.waitFor("id:market-skill-addon-15");
  expect(app.count("id:market-skill-addon-7")).toBe(1);
  expect(app.shows("id:market-skill-addon-16")).toBe(false);
  await app.press(more);
  await app.waitFor("id:market-skill-addon-16");
  expect(app.shows(more)).toBe(false);
  expect(app.shows("id:market-skill-extra-tool")).toBe(true);
  await app.type("id:skills-search", "tool-14");
  await app.waitFor("id:market-skill-addon-14");
  expect(app.shows("id:market-skill-addon-7")).toBe(false);
  expect(app.shows(more)).toBe(false);
});

test("card hover follows independent plugin and skill actions", async () => {
  const app = await open("./plugin-settings.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    reducedMotion: true,
  });
  const card = "id:plugin-card-test-config";
  await app.waitFor(card);
  const idle = app.viewStyle(card)?.backgroundColor;
  await app.hover("id:plugin-item-test-config");
  const active = app.viewStyle(card)?.backgroundColor;
  expect(active !== idle).toBe(true);
  await app.hover("id:plugin-update-test-config");
  expect(app.viewStyle(card)?.backgroundColor).toBe(active);
  await app.hover("id:plugin-menu-test-config");
  expect(app.viewStyle(card)?.backgroundColor).toBe(active);
});

test("skill cards stay highlighted over switches, install and menu buttons", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    reducedMotion: true,
  });
  await app.press("id:library-tab-skills");
  await app.waitFor("id:skill-Git Review");
  for (const [card, targets] of [
    [
      "skill-Git Review-card",
      ["skill-Git Review", "skill-enabled-Git Review", "skill-menu-Git Review"],
    ],
    ["market-skill-notes-card", ["market-skill-notes", "skill-install-notes", "skill-menu-notes"]],
  ] as const) {
    if (card === "market-skill-notes-card") await app.press("id:skills-tab-market");
    await app.waitFor("id:" + card);
    const idle = app.viewStyle("id:" + card)?.backgroundColor;
    for (const target of targets) {
      await app.hover("id:" + target);
      expect(app.viewStyle("id:" + card)?.backgroundColor !== idle).toBe(true);
    }
  }
});

test("switching devices closes skill details and restores the local manifest name", async () => {
  const app = await open("./skills.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    reducedMotion: true,
  });
  await app.press("id:library-tab-skills");
  await app.waitFor("id:skill-Git Review");
  await app.press("id:skills-tab-market");
  await app.waitFor("id:skill-install-notes");
  await app.press("id:skill-install-notes");
  await app.waitFor("id:skill-install-notes >> text:Installed");
  await app.press("id:market-skill-notes");
  await app.waitFor("id:skills-dialog");
  await app.keyboard.press("mod+shift+4");
  await app.waitFor("id:skill-Peer skill");
  expect(app.shows("id:skills-dialog")).toBe(false);
  expect(app.shows("id:skills-tab-market")).toBe(false);
  expect(app.shows("id:skills-import")).toBe(false);
  await app.keyboard.press("mod+shift+4");
  await app.waitFor("id:skill-changelog-writer");
  await app.press("id:skills-tab-market");
  await app.waitFor("id:skill-install-notes >> text:Installed");
});
