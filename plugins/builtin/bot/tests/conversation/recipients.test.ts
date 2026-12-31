import { expect, open, test } from "nsh/test";

test("收件人列表：键盘和鼠标共用当前行高亮，切换深浅主题保留位置", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    platform: "windows",
    width: 1456,
    height: 810,
    colorScheme: "light",
    reducedMotion: true,
  });
  const bot = "id:bot-recipient >> role:option[新建 Bot]";
  const room = "id:bot-recipient >> role:option[新建群聊]";
  const background = (row: string) => app.viewStyle(row)?.backgroundColor;
  await app.waitFor("id:bot-compose");
  await app.press("id:bot-compose");
  await app.waitFor(room);
  const idle = background(room);
  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "dark") await app.setColorScheme(scheme);
    const highlight = scheme === "light" ? "#0000000d" : "#ffffff1a";
    expect(background(bot)).toBe(highlight);
    await app.keyboard.press("down");
    expect(background(bot)).toBe(idle);
    expect(background(room)).toBe(highlight);
    await app.hover(room);
    await app.hover(bot);
    expect(background(room)).toBe(idle);
    expect(background(bot)).toBe(highlight);
  }
  await app.keyboard.press("enter");
  await app.waitFor("id:bot-create-page");
});
