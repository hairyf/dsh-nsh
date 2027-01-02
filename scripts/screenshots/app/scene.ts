import { expect, open, test } from "nsh/test";

const out = "__OUTPUT__";
const options = {
  colorScheme: "dark",
  reducedMotion: true,
  uiScale: 1.5,
  clock: { time: new Date(2026, 11, 27, 15, 18).getTime() },
} as const;
const desktop = {
  ...options,
  width: 2160,
  height: 1350,
  storage: { "desktop.detail.width": "600" },
};
const phone = {
  ...options,
  host: { params: { phone: true } },
  width: 402,
  height: 874,
  uiScale: 1,
  safeArea: { top: 36, bottom: 21, left: 0, right: 0 },
};
const tablet = {
  ...options,
  width: 1632,
  height: 1020,
  uiScale: 1.25,
  host: { params: { tablet: true } },
  // The group chat is still running in the tablet shot.
  clock: { time: new Date(2026, 11, 27, 15, 31).getTime() },
};

for (const [name, viewport] of Object.entries({ desktop, phone })) {
  test(`Atlas ${name} chat`, async () => {
    const app = await open("./fixture.tsx", viewport);
    await app.waitFor("id:app-composer-input");
    await app.waitFor("text:Search is 6× faster");
    await app.screenshot(`${out}/${name === "desktop" ? "chat" : "phone"}.png`);
    await app.press(name === "phone" ? "id:chat-header-new" : "text:New chat");
    await app.waitFor("id:app-chat-empty");
    if (name === "phone") {
      await app.waitFor("id:chat-open-drawer");
      expect(app.shows("id:desktop-draft-bar")).toBe(false);
      const composer = app.layout("id:app-composer-surface")!;
      expect(composer.y + composer.height).toBe(phone.height - phone.safeArea.bottom - 8);
    }
    await app.screenshot(`${out}/${name}-home.png`);
  });
}

test("Atlas code review", async () => {
  const app = await open("./fixture.tsx", desktop);
  await app.press("text:Review");
  await app.waitFor("text:src/search.ts");
  await app.press("text:src/cache.ts >> nth=0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("new LRUCache")));
  await app.screenshot(`${out}/desktop.png`);
  await app.press("label:Maximize pane");
  await app.press("label:View options");
  await app.press("text:View split diff");
  await app.waitFor("label:Restore pane");
  await app.waitUntil(() => app.count("text:View split diff") === 0);
  await app.screenshot(`${out}/review.png`);
});

test("Atlas model picker", async () => {
  const app = await open("./fixture.tsx", desktop);
  await app.press("id:chat-model");
  await app.press("id:chat-model-options");
  await app.waitFor("label:Filter choices");
  await app.waitFor("id:model-group-provider");
  await app.waitUntil(() => app.count("id:palette-row-icon") === 7);
  await app.screenshot(`${out}/model-picker.png`);
});

test("Atlas providers", async () => {
  const app = await open("./fixture.tsx", desktop);
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-nav-providers");
  await app.press("id:settings-nav-providers");
  await app.waitFor("id:provider-deepseek-custom");
  await app.waitFor("id:card-mistral");
  await app.screenshot(`${out}/providers.png`);
});

for (const [name, viewport] of Object.entries({ bot: desktop, tablet })) {
  test(`Atlas team ${name}`, async () => {
    const app = await open("./bot.tsx", viewport);
    await app.waitFor("text:All 12 tests passed.");
    await app.waitFor("id:bot-input");
    if (name === "tablet") {
      await app.waitFor("id:bot-sidebar-pane");
      await app.waitFor("id:bot-row-room:0");
      await app.waitFor("text:Atlas Docs");
      await app.waitFor("id:bot-speaking-lead");
      await app.waitFor("text:Repeat searches are 6× faster.");
    }
    await app.screenshot(`${out}/${name}.png`);
  });
}
