import { expect, open, test } from 'nsh/test'

const fixture = './replies.fixture.tsx'
for (const [platform, width, colorScheme] of [
  ['windows', 1280, 'light'], ['windows', 500, 'dark'], ['android', 390, 'dark'], ['ios', 390, 'light'],
] as const) {
  test(`DS Bot ${platform} ${width}: history, live reply and stop`, async () => {
    const app = await open(fixture, {
      platform,
      width,
      height: 850,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor("id:bot-row-bot:atlas");
    await app.press("id:bot-row-bot:atlas");
    await app.waitFor("text:历史回复");
    expect(app.texts().filter((text) => text.includes("个工具") || text.includes("想了"))).toEqual(
      [],
    );
    expect(app.count("id:bot-clock")).toBe(1);
    expect(app.shows("text:实时回复")).toBe(true);
    if (platform === "windows") {
      expect(app.shows("id:bot-reply-activity")).toBe(false);
      expect(app.shows("id:bot-stamp-old")).toBe(false);
      expect(app.shows("id:bot-stamp-reply")).toBe(false);
      expect(app.shows("id:bot-stamp-question")).toBe(false);
      expect(app.shows("id:bot-stop")).toBe(true);
    }
    const user = app.layout('id:bot-bubble-question-0')!
    const reply = app.layout('id:bot-bubble-reply-0')!
    expect(reply.x < user.x && !reply.clipped && !user.clipped).toBe(true)
    await app.press('id:bot-stop')
    await app.waitFor('text:已停止回复')
    expect(app.shows('id:bot-stop')).toBe(false)
  })
}

test('Desktop: hover actions, copy source, inspect steps, quote with draft and react', async () => {
  const app = await open(fixture, { platform: 'windows', width: 1280, height: 850, reducedMotion: true })
  await app.waitFor('id:bot-row-bot:atlas')
  await app.press('id:bot-row-bot:atlas')
  await app.waitFor('text:历史回复')
  const reply = 'id:bot-bubble-reply-0'
  expect(app.shows('id:bot-tools-bot-bubble-tail-0')).toBe(false)
  await app.hover(reply)
  await app.hover(reply + ' >> label:更多操作')
  await app.press(reply + ' >> label:更多操作')
  await app.press('text:复制')
  expect(app.clipboard()).toBe('**检查结果**')
  await app.hover(reply)
  await app.press(reply + ' >> label:更多操作')
  await app.press('text:工具步骤')
  await app.waitFor('text:用了 24 个工具 · 想了 73 秒')
  await app.press('text:关闭')
  expect(app.shows('id:bot-steps-summary')).toBe(false)
  await app.type('id:bot-input', '草稿')
  await app.hover(reply)
  await app.hover(reply + ' >> label:回复')
  await app.waitFor('text:回复')
  await app.press(reply + ' >> label:回复')
  expect(app.value('id:bot-input')).toBe('草稿')
  await app.hover('id:bot-quote-0')
  await app.waitFor('id:bot-quote-source')
  await app.press('id:bot-remove-quote-0')
  expect(app.shows('id:bot-quote-0')).toBe(false)
  expect(app.value('id:bot-input')).toBe('草稿')
  await app.hover(reply)
  await app.press(reply + ' >> label:添加表情')
  await app.press('label:👍')
  await app.press('label:移除表情 👍')
  expect(app.shows('label:移除表情 👍')).toBe(false)
  await app.hover('id:bot-bubble-question-0')
  await app.press('label:复制')
  expect(app.clipboard()).toBe('检查项目')
})

test('Touch: select, dismiss, inspect steps and copy', async () => {
  const app = await open(fixture, { platform: 'android', width: 390, height: 850, reducedMotion: true })
  await app.waitFor('id:bot-row-bot:atlas')
  await app.press('id:bot-row-bot:atlas')
  await app.waitFor('text:历史回复')
  const reply = 'id:bot-bubble-reply-0'
  await app.longPress(reply)
  await app.press('text:选择文本')
  expect(app.shows('id:bot-select-text')).toBe(true)
  await app.press('text:关闭')
  await app.longPress(reply)
  await app.press('text:工具步骤')
  await app.waitFor('text:用了 24 个工具 · 想了 73 秒')
  await app.press('text:关闭')
  await app.longPress(reply)
  await app.press('text:复制')
  expect(app.clipboard()).toBe('**检查结果**')
})

test('Desktop: room chains replies under one header; last avatar opens the member', async () => {
  const app = await open(fixture, { platform: 'windows', width: 1280, height: 850, reducedMotion: true })
  await app.waitFor('id:bot-row-room:room')
  await app.press('id:bot-row-room:room')
  await app.waitFor('text:检查完成')
  expect(app.shows('text:正在发布')).toBe(true)
  expect(app.shows('id:bot-speaker-head-post')).toBe(true)
  expect(app.shows('id:bot-speaker-head-second')).toBe(false)
  expect(app.shows('id:bot-speaker-post')).toBe(false)
  await app.press('id:bot-speaker-second')
  await app.waitFor('text:历史回复')
})

for (const platform of ['windows', 'android'] as const) {
  const width = platform === 'windows' ? 1280 : 390
  test(`DS Bot ${platform}: greeting, live wait and stop`, async () => {
    const app = await open(fixture, { platform, width, height: 850, reducedMotion: true });
    await app.waitFor("id:bot-row-bot:hello");
    await app.press("id:bot-row-bot:hello");
    await app.waitFor("text:Hello！我在 👋 今天想干点啥？");
    await app.waitFor("id:bot-reply-activity");
    expect(app.shows("text:没什么")).toBe(true);
    expect(app.shows("id:bot-stamp-hi")).toBe(platform !== "windows");
    expect(app.texts().some((text) => text.includes("个工具"))).toBe(false);
    await app.press("id:bot-stop");
    await app.waitFor("id:bot-reply-activity", { state: "gone" });
  });
  test(`DS Bot ${platform}: user copy masks credentials until explicitly revealed`, async () => {
    const app = await open(fixture, { platform, width, height: 850, reducedMotion: true })
    await app.waitFor('id:bot-row-bot:private')
    await app.press('id:bot-row-bot:private')
    await app.waitFor('label:显示密钥')
    const copy = async () => {
      if (platform === 'windows') await app.hover('id:bot-bubble-secret-0')
      else await app.longPress('id:bot-bubble-secret-0')
      await app.press('label:复制')
    }
    expect(app.texts().some(text => text.includes('abcdefghijklmn'))).toBe(false)
    if (platform === 'windows') await app.hover('id:bot-bubble-secret-0')
    else await app.longPress('id:bot-bubble-secret-0')
    await app.press('label:回复')
    await app.waitFor('id:bot-quote-0')
    expect(app.texts().some(text => text.includes('abcdefghijklmn'))).toBe(false)
    await copy()
    expect(app.clipboard()?.startsWith('示例 sk-test1***')).toBe(true)
    await app.press('label:显示密钥')
    expect(app.shows('text:示例 sk-test1234567890abcdefghijklmn')).toBe(true)
    await app.press('label:隐藏密钥')
    expect(app.texts().some(text => text.includes('abcdefghijklmn'))).toBe(false)
  })
}

test('Agent: closed history survives approval rejection', async () => {
  const app = await open(fixture, { platform: 'windows', width: 1280, height: 850, reducedMotion: true })
  await app.waitFor('id:bot-row-agent:writer')
  await app.press('id:bot-row-agent:writer')
  await app.waitFor('text:Agent 回复')
  expect(app.texts().some(text => text.includes('确认任务'))).toBe(true)
  expect(app.texts().some(text => text.includes('个工具'))).toBe(false)
  await app.press('id:bot-reject-approval')
  await app.waitFor('id:bot-reject-approval', {state: 'gone'})
  expect(app.texts().some(text => text.includes('确认任务'))).toBe(true)
})

for (const [platform, width, colorScheme] of [
  ['windows', 1280, 'light'], ['windows', 500, 'dark'], ['android', 390, 'dark'], ['ios', 390, 'light'],
] as const) {
  test(`Quote room bubbles ${platform} ${width}: preview, removal, exact current-session send`, async () => {
    const app = await open(fixture, { platform, width, height: 850, colorScheme, reducedMotion: true })
    await app.waitFor('id:bot-row-room:room')
    await app.press('id:bot-row-room:room')
    await app.waitFor('text:检查完成')
    const quote = async (bubble: string) => {
      const id = 'id:bot-bubble-' + bubble
      if (platform === 'windows') {
        await app.hover(id)
        await app.waitFor('id:bot-reply-bot-bubble-' + bubble)
        const label = id + ' >> label:回复'
        const target = app.layout(label)!
        const row = app.layout(id)!
        expect(target.clipped).toBe(false)
        expect(bubble === 'question-0' ? target.x < row.x : target.x >= row.x + row.width).toBe(true)
        await app.hover(label)
        await app.waitFor('text:回复')
        await app.press(label)
      } else {
        await app.longPress(id)
        await app.press('text:回复')
      }
    }
    await quote('post-1')
    await app.waitFor('id:bot-quote-0')
    expect(app.layout("id:bot-quote-chip-0")!.x).toBe(app.layout("id:bot-composer-surface")!.x);
    expect(app.texts('id:bot-quote-0')).toEqual(['正在发布'])
    if (platform !== 'windows') {
      await app.press('id:bot-quote-0')
      await app.waitFor('id:bot-quote-source')
      await app.press('id:bot-quote-0')
    }
    await app.type('id:bot-input', '接下来呢？')
    await quote('post-0')
    await app.waitFor('id:bot-quote-1')
    await app.press('id:bot-remove-quote-0')
    await app.waitFor('id:bot-quote-1', { state: 'gone' })
    expect(app.texts('id:bot-quote-0')).toEqual(['检查完成'])
    await quote('question-0')
    await app.waitFor('id:bot-quote-1')
    expect(app.value('id:bot-input')).toBe('接下来呢？')
    await app.press('id:bot-send')
    await app.waitFor('text:room-current')
    expect(app.texts('id:bot-bubble-echo-0')).toContain('> 检查完成\n\n> 进度如何？\n\n接下来呢？')
    expect(app.value('id:bot-input')).toBe('')
    expect(app.shows('id:bot-quote-0')).toBe(false)
  })
}

test('Flat desktop: long source preview stays in view, quote follows only its own conversation', async () => {
  const app = await open(fixture, { platform: 'windows', width: 1050, height: 900, reducedMotion: true })
  await app.waitFor('id:bot-row-bot:atlas')
  await app.press('id:bot-row-bot:atlas')
  await app.waitFor('text:历史回复')
  await app.press('id:bot-stop')
  await app.waitFor('text:已停止回复')
  await app.waitFor('id:bot-speaker-head-reply')
  const id = 'id:bot-bubble-reply-0'
  const label = id + ' >> label:回复'
  expect(app.layout(label)!.clipped).toBe(false)
  await app.hover(id)
  await app.hover(label)
  await app.waitFor('text:回复')
  await app.press(label)
  await app.waitFor('id:bot-quote-0')
  const preview = app.layout('id:bot-quote-0')!
  const list = app.layout('id:app-message-list')!
  expect(preview.width > 0 && preview.width <= 481 && preview.x + preview.width <= list.x + list.width).toBe(true)
  expect(preview.y + preview.height <= app.layout('id:bot-input')!.y).toBe(true)
  await app.hover('id:bot-quote-0')
  await app.waitFor('id:bot-quote-source')
  expect(app.texts('id:bot-quote-source')).toEqual(['**检查结果**\n\n  ' + '长句'.repeat(110)])
  await app.press('id:bot-row-room:room')
  await app.waitFor('text:已发布')
  expect(app.shows('id:bot-quote-0')).toBe(false)
  await app.press('id:bot-row-bot:atlas')
  await app.waitFor('id:bot-quote-0')
  expect(app.value('id:bot-input')).toBe('')
  await app.press('id:bot-send')
  await app.waitFor('id:bot-quote-0', { state: 'gone' })
})
