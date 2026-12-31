import { expect, open, test } from 'nsh/test';

for (const [platform, width, colorScheme] of [
  ['windows', 1680, 'light'], ['windows', 490, 'dark'], ['android', 390, 'dark'], ['ios', 390, 'light'],
] as const) {
  test(`Side quotes ${platform} ${width}: reply to answer and question without editing main`, async () => {
    const app = await open("../fixtures/visual.fixture.tsx", {
      platform,
      width,
      colorScheme,
      height: 900,
      reducedMotion: true,
    });
    if (width < 640) {
      await app.waitFor('id:bot-main');
      await app.press('id:bot-main');
    }
    await app.waitFor('text:请核对消息来源和侧边栏设置。');
    await app.type('id:bot-input', '主对话');
    await app.press('id:bot-details');
    await app.press('id:bot-side-tab-side-chief');
    await app.waitFor('text:已完成样本检查。');
    const reply = async (role: string) => {
      const id = `bot-side-bubble-${role}-q1`;
      if (platform === 'windows') {
        await app.hover('id:' + id);
        await app.waitFor('id:bot-reply-' + id);
        await app.press('id:bot-reply-' + id);
      } else {
        await app.longPress('id:' + id);
        await app.press('text:回复');
      }
    };
    const quote = 'id:bot-side-quote-0';
    await reply('assistant');
    await app.waitFor(quote);
    expect(app.layout("id:bot-side-quote-chip-0")!.x).toBe(
      app.layout("id:bot-side-composer-surface")!.x,
    );
    expect(app.texts(quote)).toEqual(['已完成样本检查。']);
    expect(app.value('id:bot-side-input')).toBe('');
    await reply('user');
    await app.waitFor('id:bot-side-quote-1');
    await app.press('id:bot-side-remove-quote-0');
    await app.waitFor('id:bot-side-quote-1', { state: 'gone' });
    expect(app.texts(quote)).toEqual(['对照进展']);
    await app.press('id:bot-tab-details');
    await app.press('id:bot-side-tab-side-chief');
    await app.waitFor(quote);
    await app.press('id:bot-side-send');
    await app.waitFor('text:> 对照进展');
    expect(app.shows(quote)).toBe(false);
    await app.press('id:bot-close-details');
    expect(app.shows('id:bot-quote-0')).toBe(false);
    expect(app.value('id:bot-input')).toBe('主对话');
  });
}

test("Side quotes: stopping an answer and retrying a failed ask preserve masked quotes and edits", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    platform: "windows",
    width: 1680,
    height: 1080,
    reducedMotion: true,
  });
  await app.waitFor("text:请核对消息来源和侧边栏设置。");
  await app.press("id:bot-details");
  await app.press("id:bot-side-tab-side-chief");
  const input = "id:bot-side-input",
    send = "id:bot-side-send";
  const secret = "示例 sk-test1234567890abcdefghijklmn";
  await app.type(input, secret);
  await app.press(send);
  const bubble = 'bot-side-bubble-user-q-8';
  await app.waitFor('id:' + bubble);
  const masked = app.texts('id:' + bubble)[0];
  expect(masked.includes('***')).toBe(true);
  expect(app.texts().some(s => s.includes('abcdefghijklmn'))).toBe(false);
  await app.type(input, '等待回答');
  await app.press(send);
  await app.waitFor('text:回答中…');
  expect(app.shows('id:bot-side-bubble-assistant-q-9')).toBe(false);
  await app.hover('id:' + bubble);
  await app.press('id:bot-reply-' + bubble);
  const quote = 'id:bot-side-quote-0';
  await app.hover(quote);
  await app.waitFor('id:bot-side-quote-source');
  expect(app.texts('id:bot-side-quote-source')).toEqual([masked]);
  await app.type(input, '失败后重试');
  await app.press('id:bot-side-stop');
  await app.waitFor(send);
  expect(app.texts(quote)).toEqual([masked]);
  expect(app.value(input)).toBe('失败后重试');
  await app.press(send);
  await app.waitFor('text:Error: 侧聊暂时离线');
  expect(app.texts(quote)).toEqual([masked]);
  expect(app.value(input)).toBe('失败后重试');
  await app.press(send);
  await app.waitFor('text:> ' + masked + '\n\n失败后重试');
  expect(app.shows(quote)).toBe(false);
  expect(app.value(input)).toBe('');
});
