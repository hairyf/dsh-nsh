import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1180, "light"],
  ["windows", 540, "dark"],
  ["android", 390, "dark"],
  ["ios", 390, "light"],
] as const) {
  test(`DS Bot: keep the composer during sync on ${platform} ${width}`, async () => {
    const app = await open("../fixtures/bot.fixture.tsx", {
      platform, width, colorScheme, height: 810, reducedMotion: true,
      host: { params: { holdSession: "s" } },
    });
    const input = "id:bot-input";
    await app.press("id:bot-row-bot:a");
    await app.waitFor("text:Syncing conversation…");
    const composer = app.layout("id:bot-composer-surface")!;
    expect(composer.clipped).toBe(false);
    await app.type(input, "writing");
    expect(app.enabled("id:bot-send")).toBe(false);
    if (width >= 640) {
      await app.press("id:bot-row-room:g");
      await app.waitFor("text:Group reply");
      expect(app.value(input)).toBe("");
      await app.press("id:bot-row-bot:a");
      await app.waitFor("text:Syncing conversation…");
      expect(app.value(input)).toBe("writing");
    }
    await app.press("id:fixture-release-chat");
    await app.waitFor("text:Earlier text");
    expect(app.layout("id:bot-composer-surface")).toEqual(composer);
    expect(app.value(input)).toBe("writing");
    await app.press("id:bot-send");
    await app.waitFor("text:Reply writing");
  });
}

test("DS Bot: a different session from the host leaves typing with the original session", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    platform: "windows", width: 1180, height: 810, reducedMotion: true,
    host: { params: { holdSession: "s", replaceSession: true } },
  });
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Syncing conversation…");
  await app.type("id:bot-input", "original draft");
  await app.press("id:fixture-release-chat");
  await app.waitFor("text:Hello");
  expect(app.value("id:bot-input")).toBe("");
  expect(app.shows("id:bot-live-voice")).toBe(true);
  expect(app.shows("id:bot-send")).toBe(false);
  const key = "ds-bot.draft.v2." + JSON.stringify(["one", "bot:a", "s"]);
  expect(JSON.parse(app.storage()[key]).text).toBe("original draft");
});

test("DS Bot: mobile draft isolation and session delivery", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.type("id:bot-input", "draft");
  await app.press("id:bot-back");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  expect(app.value("id:bot-input")).toBe("");
  await app.type("id:bot-input", "group on first device");
  await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  expect(app.value("id:bot-input")).toBe("");
  await app.type("id:bot-input", "Atlas on second device");
  await app.press("id:bot-back");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  expect(app.value("id:bot-input")).toBe("");
  await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Group reply");
  expect(app.value("id:bot-input")).toBe("group on first device");
  await app.press("id:bot-back");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello");
  // The conversation stays mounted while the native sheet animates out.
  await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
  expect(app.value("id:bot-input")).toBe("draft");
  await app.press("id:bot-send");
  await app.waitFor("text:Reply draft");
  expect(app.value("id:bot-input")).toBe("");
  await app.waitFor("id:bot-stop");
  await app.press("id:bot-stop");
  await app.waitFor("text:Stopped");
  await app.press("id:bot-back");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  expect(app.value("id:bot-input")).toBe("group on first device");
  await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Group reply");
  expect(app.value("id:bot-input")).toBe("");
  await app.press("id:bot-back");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Stopped");
  expect(app.value("id:bot-input")).toBe("Atlas on second device");
});

test("DS Bot: desktop restores each device's chat and remembers closing it", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 1024,
    height: 760,
    platform: "windows",
  });
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Group");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Hello");
  await app.rightClick("id:bot-row-bot:a");
  await app.press("text:Mark as Unread");
  expect(app.shows("id:bot-input")).toBe(false);
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Group reply");
  await app.press("id:fixture-change-device");
  await app.waitFor("text:Atlas");
  expect(app.shows("id:bot-input")).toBe(false);
});
test("DS Bot: history, bot edits, fresh part and question reply", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390, height: 800, platform: "android", host: { params: { holdSession: "part2" } },
  });
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.waitFor("text:Earlier text");
  await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
  expect(app.shows("id:bot-earlier")).toBe(false);
  await app.press("id:bot-details");
  await app.type("id:bot-label", "Research");
  await app.submit("id:bot-label");
  expect(app.value("id:bot-label")).toBe("Research");
  await app.press("id:bot-close-details");
  await app.waitFor("text:Earlier text");
  await app.press("id:bot-back");
  await app.waitFor("text:Research");
  await app.press("id:bot-row-bot:a");
  await app.waitFor("text:Hello");
  await app.waitFor("id:bot-mobile-drawer", { state: "gone" });
  await app.type("id:bot-input", "old draft");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.press("id:bot-new-session");
  await app.waitFor("text:Syncing conversation…");
  expect(app.value("id:bot-input")).toBe("");
  await app.type("id:bot-input", "fresh draft");
  expect(app.enabled("id:bot-send")).toBe(false);
  await app.press("id:fixture-release-chat");
  await app.waitFor("text:Fresh part");
  expect(app.value("id:bot-input")).toBe("fresh draft");
  expect(app.shows("id:bot-earlier")).toBe(false);
  await app.waitFor("text:Ready?");
  await app.press("text:Yes");
  await app.waitFor("text:Ready?", { state: "gone" });
  await app.press("id:bot-back");
  await app.waitFor("text:Answered");
});
test("DS Bot: group settings and first DSH agent session", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Group");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.type("id:bot-description", "Notes");
  // Move focus to another native input so the multiline notice submits on blur.
  const originalName = app.value("id:bot-edit-name");
  await app.type("id:bot-edit-name", "x");
  await app.keyboard.press("backspace");
  expect(app.value("id:bot-edit-name")).toBe(originalName);
  await app.press("id:bot-close-details");
  await app.waitFor("text:Group reply");
  await app.press("id:bot-details");
  await app.waitFor("text:Notes");
  await app.press("text:Notes");
  expect(app.value("id:bot-description")).toBe("Notes");
  await app.press("id:bot-close-details");
  await app.press("id:bot-back");
  await app.press("text:Writer");
  await app.waitFor("id:bot-start");
  await app.press("id:bot-start");
  await app.waitFor("text:Session ready");
});
test("DS Bot: mobile team preferences open and close", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 360,
    height: 720,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("id:bot-open-search");
  await app.waitFor("id:bot-search >> text:Settings");
  await app.press("id:bot-search >> text:Settings");
  await app.waitFor("id:app-settings-page");
  await app.press("id:compact-page-back");
  await app.press("id:chat-open-drawer");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
});
test("desktop drawer keeps chat visible and opens the duplicated Bot", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 1200,
    height: 820,
    platform: "windows",
  });
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  expect(app.shows("text:Hello")).toBe(true);
  await app.press("id:bot-edit-settings");
  await app.press("id:bot-duplicate");
  await app.waitFor("text:Copy ready");
});
test("mobile subpage back and remote folder change", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("id:bot-open-search");
  await app.waitFor("id:bot-search >> text:Settings");
  await app.press("id:bot-search >> text:Settings");
  await app.type("id:settings-search", "Models");
  await app.press("id:settings-entry-ds-bot-models");
  await app.waitFor("text:Default model for new Bots");
  await app.press("id:compact-page-back");
  await app.waitFor("id:app-settings-page");
  await app.press("id:compact-page-back");
  await app.press("id:chat-open-drawer");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  await app.press("id:bot-folder");
  await app.waitFor("text:Browse folders…");
  await app.press("text:Browse folders…");
  await app.waitFor("text:Project");
  await app.press("text:Project");
  await app.waitFor("id:bot-folder-picker-crumb-2");
  await app.press("id:bot-folder-picker-choose");
  await app.waitFor("id:bot-folder-picker-choose", { state: "gone" });
  await app.waitFor("id:bot-folder >> text:project");
  await app.press("id:bot-folder");
  await app.waitFor("id:bot-folder-backdrop");
  expect(app.texts()).toContain("/work/project");
  await app.back();
  await app.press("id:bot-close-details");
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  await app.waitFor("id:bot-folder");
  await app.press("id:bot-folder");
  await app.waitFor("id:bot-folder-backdrop");
  expect(app.texts()).toContain("/work/project");
  await app.back();
});

test("DS Bot: failed send shows one host error, keeps draft and allows retry", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.type("id:bot-input", "resend");
  await app.press("id:bot-send");
  await app.waitFor("text:1:error:DS Bot:Message refused");
  expect(app.texts().filter((text) => text.includes("Message refused")).length).toBe(1);
  expect(app.value("id:bot-input")).toBe("resend");
  await app.press("id:bot-send");
  await app.waitFor("text:Reply resend");
  expect(app.value("id:bot-input")).toBe("");
});

test("DS Bot: creation failure keeps the form and shows one host notice", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("id:bot-compose");
  await app.waitFor("text:Create new Bot");
  await app.press("text:Create new Bot");
  await app.waitFor("id:bot-name");
  await app.type("id:bot-name", "Refuse");
  await app.press("id:bot-create-submit");
  await app.waitFor("id:bot-create-page >> text:Creation refused");
  expect(app.texts().filter(text => text.includes("Creation refused")).length).toBe(1);
  expect(app.value("id:bot-name")).toBe("Refuse");
  await app.press("id:bot-create-cancel");
  await app.waitFor("text:Create new Bot");
  await app.press("text:Create new Bot");
  await app.waitFor("id:bot-name");
  expect(app.value("id:bot-name")).toBe("");
  await app.press("id:bot-create-close");
  await app.waitFor("text:Atlas");
});
test("DS Bot: fresh Bot and unnamed group open only after the roster updates", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("id:bot-compose");
  await app.waitFor("text:Create new Bot");
  await app.press("text:Create new Bot");
  await app.waitFor("id:bot-name");
  await app.press("id:bot-create-submit");
  await app.waitFor("id:bot-close-details");
  await app.press("id:bot-close-details");
  await app.waitFor("text:Created New Bot");
  await app.press("id:bot-back");
  await app.press("id:bot-compose");
  await app.waitFor("text:Create group chat");
  await app.press("text:Create group chat");
  await app.press("id:bot-pick-new");
  await app.waitFor("id:bot-remove-new");
  await app.press("id:bot-pick-a");
  await app.waitFor("id:bot-remove-a");
  await app.press("id:bot-create");
  await app.waitFor("text:Group created");
});

test("DS Bot: pin keeps pending edits, same-chat notification returns to conversation", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
  });
  await app.waitFor("text:Atlas");
  await app.press("id:bot-compose");
  await app.waitFor("text:Create new Bot");
  await app.press("text:Create new Bot");
  await app.waitFor("id:bot-name");
  await app.keyboard.press("mod+shift+j");
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.type("id:bot-role", "Unsubmitted");
  await app.press("id:bot-pin >> label:Pin chat");
  await app.waitFor("text:Atlas pinned by Host");
  expect(app.value("id:bot-role")).toBe("Unsubmitted");
  await app.keyboard.press("mod+shift+j");
  await app.waitFor("id:bot-detail-pane", { state: "gone" });
  await app.waitFor("text:Hello");
  expect(app.shows("id:bot-role")).toBe(false);
});
