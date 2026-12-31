import { expect, open, test } from 'nsh/test'

for (const [platform, width, colorScheme] of [
  ['windows', 1280, 'light'], ['windows', 500, 'dark'], ['android', 390, 'dark'],
] as const) {
  test(`DS Bot: ${platform} ${width} schedule, clock and interrupted turn disclosure`, async () => {
    const app = await open('./system-notice.fixture.tsx', { platform, width, height: 800, colorScheme, reducedMotion: true })
    await app.waitFor('id:bot-failure-details')
    const clock = app.layout('id:bot-clock')!
    const schedule = app.layout('id:bot-schedule')!
    const card = app.layout('id:bot-turn-failure')!
    expect(app.texts().some(text => text.endsWith('18:00'))).toBe(true)
    expect(app.texts().some(text => text.startsWith('定时任务：执行每日全自动发版'))).toBe(true)
    expect(app.texts().some(text => text.includes('不应显示的尾部'))).toBe(false)
    expect(app.shows('text:DeepSeek Harness 中断，本轮未能完成。')).toBe(true)
    expect(app.shows('text:技术详情')).toBe(true)
    expect(clock.y + clock.height <= schedule.y && schedule.height <= 24).toBe(true)
    expect(schedule.y + schedule.height <= card.y && card.y + card.height <= app.layout('id:bot-input')!.y).toBe(true)
    await app.press('id:bot-failure-details')
    await app.waitFor('text:INTERRUPTED')
    expect(app.shows('text:The DSH process exited before this turn finished.')).toBe(true)
    expect(app.shows('id:bot-failure-copy')).toBe(true)
    const openCard = app.layout('id:bot-turn-failure')!
    expect(openCard.height > card.height && openCard.x + openCard.width <= width).toBe(true)
    await app.press('id:bot-failure-details')
    expect(app.layout('id:bot-turn-failure')!.height).toBe(card.height)
    await app.press('id:bot-failure-details')
    await app.waitFor('text:INTERRUPTED')
  })
}
