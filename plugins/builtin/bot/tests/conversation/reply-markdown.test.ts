import { expect, open, test } from 'nsh/test'

const fixture = './reply-markdown.fixture.tsx'
for (const [platform, width, colorScheme] of [
  ['windows', 1280, 'light'], ['windows', 500, 'dark'], ['android', 390, 'dark'], ['ios', 390, 'light'],
] as const) {
  const desktop = platform === 'windows'
  const options = { platform, width, colorScheme, height: 900, reducedMotion: true }
  test(`DS Bot ${platform} ${width}: links and emphasis in replies and side conversations`, async () => {
    const app = await open(fixture, options)
    for (const id of ['direct', 'side']) {
      await app.press('id:' + id)
      expect(app.texts('id:body').join('')).toContain('查到了，你桌面上的 nul 是一个 0 字节的空文件。')
    }
  })
  test(`DS Bot ${platform} ${width}: no partial URL in long reply preview`, async () => {
    const app = await open(fixture, options)
    for (const id of ['room', 'first', 'huge']) {
      await app.press('id:' + id)
      const body = () => app.texts('id:body').join('')
      expect(body().includes('github.com')).toBe(false)
      const toggle = app.texts().find(text => text.startsWith('显示全部'))
      if (desktop) {
        expect(!!toggle).toBe(true)
        await app.press('text:' + toggle)
      }
      expect(body()).toContain('点击打开已填写好的 GitHub Issue')
      expect(body().includes('github.com')).toBe(false)
      if (desktop && id !== 'huge') {
        await app.press('text:收起')
        expect(body().includes('github.com')).toBe(false)
      }
    }
  })
  test(`DS Bot ${platform} ${width}: partial wire text and same-key completion`, async () => {
    const app = await open(fixture, options)
    await app.press('id:partial')
    const body = () => app.texts('id:body').join('')
    expect(body()).toContain('链接不完整')
    expect(body().includes('github.com')).toBe(false)
    const copy = async () => {
      if (desktop) {
        await app.hover('id:bot-bubble-md-0')
        await app.press('label:更多操作')
      } else await app.longPress('id:bot-bubble-md-0')
      await app.press('text:复制')
      return app.clipboard()
    }
    const source = await copy()
    expect(source?.includes('https://github.com/Fei-Craft/DS-Bot/')).toBe(true)
    expect(source?.endsWith('%E')).toBe(true)
    expect((source?.length ?? 0) > 1000).toBe(true)
    await app.press('id:side-cut')
    expect(body()).toContain('链接不完整')
    expect(body().includes('github.com')).toBe(false)
    await app.press('label:复制原文')
    expect(app.clipboard()).toBe('侧聊：' + source)
    await app.press('id:live')
    expect(body().includes('github.com')).toBe(false)
    expect(body().includes('链接不完整')).toBe(false)
    await app.press('id:complete')
    expect(body()).toContain('点击打开已填写好的 GitHub Issue')
    expect(body().includes('github.com')).toBe(false)
    expect((await copy())?.endsWith('%E4%B8%AD)')).toBe(true)
    await app.press('id:attached')
    expect(body()).toContain('链接不完整')
    expect(body()).toContain('Group report.txt')
    expect(body().includes('github.com')).toBe(false)
  })
}
