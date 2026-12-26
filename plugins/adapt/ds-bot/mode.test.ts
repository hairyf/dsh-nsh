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
  await app.press('id:disable-mode');
  await app.waitFor('id:app-composer-input');
  expect(app.value('id:app-composer-input')).toBe('draft A');
  if (mobile) await app.press('id:chat-open-drawer');
  expect(app.shows('id:mode-switch')).toBe(false);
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
  expect(app.texts('id:settings-group-general')).toEqual(['通用设置']);
  expect(app.texts('id:settings-group-ds-bot')).toEqual(['DS Bot']);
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
