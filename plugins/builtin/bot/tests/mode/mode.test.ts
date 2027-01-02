import { expect, open, test } from 'nsh/test';
const options = { platform:'windows', width:1280, height:800, reducedMotion:true } as const;

for (const platform of ['windows', 'android'] as const) test(`${platform}: enable mode, switch to Bot, disable to restore classic draft`, async () => {
  const mobile = platform === 'android';
  const app = await open('./mode.fixture.tsx', { ...options, platform, width:mobile ? 500 : options.width });
  await app.press('id:connect');
  await app.press('id:ready');
  await app.waitFor('id:app-composer-input');
  await app.type('id:app-composer-input','draft A');
  await app.press('id:enable-mode');
  if (mobile) await app.press('id:chat-open-drawer');
  await app.waitFor('id:mode-switch');
  expect(app.texts('id:mode-switch')).toEqual(['Go to DS Bot']);
  await app.press('id:mode-switch');
  await app.waitFor('id:ds-bot-root');
  await app.waitFor('id:app-nav-devices');
  await app.waitFor('id:app-nav-settings');
  expect(app.shows('id:app-composer-input')).toBe(false);
  if (mobile) {
    await app.waitFor('id:bot-refresh');
    await app.back();
    await app.waitFor('id:bot-mobile-drawer', { state: 'gone' });
    await app.press('id:chat-open-drawer');
    await app.press('id:bot-refresh');
    await app.back();
    await app.waitFor('id:bot-mobile-drawer', { state: 'gone' });
  }
  await app.press('id:disable-mode');
  await app.waitFor('id:app-composer-input');
  expect(app.storage()['app.mode']).toBe('classic');
  expect(app.value('id:app-composer-input')).toBe('draft A');
  if (mobile) await app.press('id:chat-open-drawer');
  expect(app.shows('id:mode-switch')).toBe(false);
});

for (const platform of ["windows", "android"] as const)
  test(`${platform}: restore Bot without mounting classic during startup or discovery`, async () => {
    const app = await open("./mode.fixture.tsx", {
      ...options,
      platform,
      width: platform === "android" ? 390 : options.width,
      storage: {
        "app.mode": "ds-bot",
        "mobile.connection.v1": JSON.stringify({ mode: { kind: "local" } }),
      },
    });
    expect(app.count("id:app-composer-input")).toBe(0);
    await app.waitFor("id:mode-restoring");
    await app.waitFor("id:mode-engine-loading >> text:Starting engine…");
    expect(app.shows("id:bot-compose")).toBe(false);
    await app.press("id:restore");
    await app.waitFor("text:Startup inventory");
    await app.waitFor("id:bot-compose");
    expect(app.accessibility("id:bot-compose")?.disabled).toBe(true);
    expect(app.count("id:app-composer-input")).toBe(0);
    expect(app.count("id:ds-bot-root")).toBe(0);
    await app.press("id:ready");
    await app.waitFor("text:Checking inventory");
    await app.waitFor("id:mode-restoring");
    expect(app.count("id:app-main-surface")).toBe(1);
    expect(app.shows("text:Premature RPC")).toBe(false);
    expect(app.shows("id:draft-choices")).toBe(false);
    expect(app.count("id:ds-bot-root")).toBe(0);
    await app.press("id:release");
    await app.waitFor("id:ds-bot-root");
    expect(app.count("id:app-composer-input")).toBe(0);
    await app.press("id:mode-switch");
    await app.waitFor("id:app-composer-input");
    expect(app.storage()["app.mode"]).toBe("classic");
  });

for (const folded of [false, true])
  test(`desktop startup keeps the disabled mode frame in place, folded=${folded}`, async () => {
    const app = await open("./mode.fixture.tsx", {
      ...options,
      width: 1804,
      height: 1162,
      colorScheme: folded ? "dark" : "light",
      storage: { "app.mode": "ds-bot", "desktop.sidebar": JSON.stringify({ width: 310, folded }) },
    });
    await app.press("id:restore");
    await app.waitFor("id:mode-restoring >> id:desktop-fold");
    const before = app.layout("id:bot-sidebar-pane")?.width ?? 0;
    expect(before).toBe(folded ? 0 : 310);
    expect(app.shows("id:desktop-title-search")).toBe(false);
    for (const id of [
      "desktop-fold",
      "mode-switch",
      "bot-compose",
      "bot-plugins",
      "bot-inbox",
      "app-nav-devices",
      "app-nav-schedules",
      "app-nav-settings",
    ]) {
      if (folded && id !== "desktop-fold" && id !== "mode-switch")
        expect(app.shows("id:" + id)).toBe(false);
      else expect(app.accessibility("id:" + id)?.disabled).toBe(true);
    }
    for (const key of ["ctrl+k", "ctrl+b", "ctrl+shift+m", "ctrl+n", "tab", "enter"])
      await app.keyboard.press(key);
    expect(app.shows("id:bot-search")).toBe(false);
    expect(app.shows("id:app-composer-input")).toBe(false);
    expect(app.storage()["app.mode"]).toBe("ds-bot");
    await app.press("id:ready");
    await app.waitFor("text:Checking inventory");
    expect(app.shows("text:Premature RPC")).toBe(false);
    await app.press("id:release");
    await app.waitFor("id:ds-bot-root");
    expect(app.layout("id:bot-sidebar-pane")?.width ?? 0).toBe(before);
    if (folded) await app.press("id:desktop-fold");
    expect(app.layout("id:bot-sidebar-pane")!.width).toBe(310);
    expect(app.shows("id:mode-restoring")).toBe(false);
    await app.press("id:app-nav-settings");
    await app.waitFor("id:settings-sidebar");
  });

for (const [platform, width] of [['windows',1804],['windows',640],['android',390]] as const) test(`${platform} ${width}: startup only loads the engine inside the viewport`, async () => {
  const app = await open('./mode.fixture.tsx', { ...options, platform, width, height:width===1804 ? 1162 : 820,
    storage: { 'app.mode':'ds-bot','fixture.preview':'1','mobile.connection.v1':JSON.stringify({mode:{kind:'local'}}) } });
  await app.waitFor('id:mode-restoring >> text:DS Bot');
  await app.waitFor('id:app-main-surface >> text:正在加载内核…');
  expect(app.shows('id:ready')).toBe(false);
  expect(app.shows('id:app-composer-input')).toBe(false);
  const main = app.layout('id:app-main-surface')!;
  const tool = app.layout('id:bot-compose')!;
  const loading = app.layout('id:mode-engine-loading')!;
  expect(tool.height > 0 && tool.width > 0).toBe(true);
  expect(loading.width).toBe(main.width);
  if (width === 1804) expect(tool.x + tool.width <= main.x).toBe(true);
  else {
    expect(tool.y + tool.height <= loading.y).toBe(true);
    expect(app.accessibility(platform === 'android' ? 'id:bot-open-search' : 'id:chat-open-drawer')?.disabled).toBe(true);
  }
});

test('an old mode preference never previews a disabled plugin and the next launch stays classic', async () => {
  const app = await open('./mode.fixture.tsx', { ...options, storage:{ 'app.mode':'ds-bot' } });
  await app.waitFor('id:mode-sidebar');
  expect(app.shows('id:bot-sidebar-pane')).toBe(false);
  await app.press('id:connect');
  await app.waitFor('text:Startup inventory');
  await app.waitFor('id:mode-sidebar');
  expect(app.shows('id:mode-engine-loading')).toBe(true);
  expect(app.shows('id:bot-compose')).toBe(false);
  expect(app.shows('id:mode-switch')).toBe(false);
  expect(app.accessibility('id:app-nav-settings')?.disabled).toBe(true);
  await app.press('id:ready');
  await app.waitFor('id:app-composer-input');
  expect(app.storage()['app.mode']).toBe('classic');
  const reopened = await open('./mode.fixture.tsx', { ...options, storage:app.storage() });
  await reopened.waitFor('id:app-composer-input');
  expect(reopened.shows('id:bot-sidebar-pane')).toBe(false);
  await reopened.press('id:restore');
  await reopened.press('id:ready');
  await reopened.press('id:release');
  await reopened.waitFor('text:Go to DS Bot');
});

for (const reason of ['incompatible', 'removed', 'conflict']) test(reason + ' restores classic permanently for this device', async () => {
  const app = await open('./mode.fixture.tsx', { ...options, storage:{ 'app.mode':'ds-bot' } });
  await app.press('id:restore');
  await app.press('id:ready');
  await app.waitFor('text:Checking inventory');
  await app.press('id:release');
  await app.waitFor('id:ds-bot-root');
  await app.press('id:' + reason);
  await app.waitFor('id:app-composer-input');
  expect(app.storage()['app.mode']).toBe('classic');
});

test('a failed first discovery falls back, retries, and never reuses the mode on a disabled device', async () => {
  const app = await open('./mode.fixture.tsx', { ...options, storage: { 'app.mode': 'ds-bot' } });
  await app.press('id:restore');
  await app.press('id:ready');
  await app.waitFor('text:Checking inventory');
  await app.press('id:fail');
  await app.waitFor('id:app-composer-input');
  expect(app.storage()['app.mode']).toBe('ds-bot');
  await app.press('id:mode-switch');
  await app.press('id:mode-retry');
  await app.waitFor('id:ds-bot-root');
  await app.press('id:offline');
  expect(app.shows('id:ds-bot-root')).toBe(true);
  expect(app.shows('id:mode-switch')).toBe(false);
  await app.press('id:connect');
  await app.press('id:ready');
  await app.waitFor('id:mode-switch');
  await app.press('id:other-device');
  await app.waitFor('text:Checking inventory');
  expect(app.count('id:ds-bot-root')).toBe(0);
  await app.waitFor('id:app-composer-input');
  await app.press('id:release');
  await app.waitFor('id:app-composer-input');
  expect(app.shows('id:mode-switch')).toBe(false);
  expect(app.storage()['app.mode']).toBe('ds-bot');
  await app.press('id:enable-mode');
  await app.waitFor('text:Go to DS Bot');
  await app.press('id:mode-switch');
  await app.waitFor('id:ds-bot-root');
  await app.press('id:mode-switch');
  await app.waitFor('id:app-composer-input');
  expect(app.storage()['app.mode']).toBe('ds-bot');
  await app.press('id:local-device');
  await app.waitFor('id:ds-bot-root');
});

test('an unknown saved mode does not block the classic startup', async () => {
  const app = await open('./mode.fixture.tsx', { ...options, storage: { 'app.mode': 'unknown' } });
  await app.waitFor('id:app-composer-input');
  expect(app.shows('id:mode-restoring')).toBe(false);
});

test('ready refreshes the inventory read during startup', async () => {
  const app = await open('./mode.fixture.tsx', options);
  await app.press('id:connect');
  await app.press('id:enable-mode');
  await app.waitFor('text:Applied');
  await app.waitFor('text:Startup inventory');
  expect(app.shows('id:mode-switch')).toBe(false);
  await app.press('id:ready');
  await app.waitFor('text:Ready inventory');
  await app.waitFor('id:mode-switch');
});

test('Chinese wide sidebar diagnoses pending host and rechecks activation', async () => {
  const app = await open('./mode.fixture.tsx', { ...options, width: 1680, height: 960 });
  await app.press('id:zh');
  await app.press('id:connect');
  await app.press('id:ready');
  await app.press('id:pending');
  await app.waitFor('id:mode-switch');
  expect(app.texts('id:mode-switch')).toEqual(['前往 DS Bot']);
  await app.press('id:activated');
  await app.press('id:mode-switch');
  await app.waitFor('text:DS Bot · 正在启动主插件');
  expect(app.shows('id:ds-bot-root')).toBe(false);
  await app.press('id:mode-retry');
  await app.press('id:mode-switch');
  await app.waitFor('id:ds-bot-root');
  await app.waitFor('id:app-nav-devices');
  await app.waitFor('id:app-nav-settings');
  await app.press('id:app-nav-settings');
  await app.waitFor('id:settings-sidebar');
  expect(app.texts('id:settings-group-general')).toEqual(['偏好设置']);
  expect(app.texts('id:settings-group-ds-bot')).toEqual(['机器人']);
  expect(app.shows('id:bot-team-settings')).toBe(false);
  expect(app.shows('id:bot-team-plugins')).toBe(false);
  await app.press('id:settings-back-to-app');
  await app.waitFor('id:mode-switch');
  await app.press('id:mode-switch');
  await app.waitFor('id:app-composer-input');
  expect(app.shows('id:ds-bot-root')).toBe(false);
});

test('an unconfirmed host toggle does not expose a mode', async () => {
  const app = await open('./mode.fixture.tsx', options);
  await app.press('id:connect');
  await app.press('id:ready');
  await app.press('id:timeout');
  await app.waitFor('text:Rejected');
  expect(app.shows('id:mode-switch')).toBe(false);
  expect(app.shows('id:ds-bot-root')).toBe(false);
});

test('Chinese mode menu explains a failed main fiber even with two active helpers', async () => {
  const app = await open('./mode.fixture.tsx', options);
  await app.press('id:zh');
  await app.press('id:connect');
  await app.press('id:ready');
  await app.press('id:conflict');
  await app.waitFor('id:mode-switch');
  await app.press('id:mode-switch');
  await app.waitFor('text:DS Bot · dsh-llm 缺少 assertNever');
  expect(app.shows('id:mode-help-ds-bot')).toBe(true);
  expect(app.shows('id:mode-retry')).toBe(true);
  expect(app.shows('id:ds-bot-root')).toBe(false);
});
