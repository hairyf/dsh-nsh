import { expect, open, test } from "nsh/test";
import { markdownForDisplay } from "../../components/markdown-link";

const url =
  "https://github.com/example/project/issues/new?template=bug.yml&title=%5BBug%5D+" +
  "%E4%B8%AD".repeat(300) +
  "&body=fn(a(b))#issue";
const cut = `[Issue](${url.split("&body")[0]}%E`;

test("Markdown: only compact a cut-off named URL in prose, never code or valid links", () => {
  const compact = "Issue（链接不完整）";
  expect(markdownForDisplay(cut)).toBe(compact);
  expect(markdownForDisplay(cut + "…\n\nFile.txt")).toBe(compact + "\n\nFile.txt");
  expect(markdownForDisplay(cut, true)).toBe(cut);
  expect(markdownForDisplay(`正文：${cut}\n下一行`)).toBe(`正文：${compact}\n下一行`);
  for (const literal of [
    "!" + cut,
    "\\" + cut,
    "`" + cut + "`",
    "~~~md\n" + cut + "\n~~~",
    "    " + cut,
    "$$\n" + cut + "\n$$",
    cut + "4) after",
    cut + "4\n)",
    cut + " text",
    `[name](${url})`,
    "[short](https://example.org/",
  ]) {
    expect(markdownForDisplay(literal)).toBe(literal);
    expect(markdownForDisplay(literal + "\n\n" + cut)).toBe(literal + "\n\n" + compact);
  }
});

for (const [platform, width, colorScheme] of [
  ["windows", 880, "light"],
  ["windows", 460, "dark"],
  ["android", 360, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(`Markdown: host and native links on ${platform} ${width}`, async () => {
    const app = await open("./markdown.fixture.tsx", {
      platform,
      width,
      height: 1000,
      colorScheme,
      reducedMotion: true,
    });
    const texts = app.texts();
    for (const label of [
      "查到了，你桌面上的 nul 是一个 0 字节的空文件。",
      "文档",
      "本地",
      "[代码](https://example.org/code) [citation 3] [stock ABC]",
      "Issue（链接不完整）",
      "保留后文",
      "危险 共享 应用 空 路径",
    ])
      expect(texts).toContain(label);
    expect(texts.some((t) => t.includes("%E4%"))).toBe(false);
    for (const label of [
      "危险 共享 应用 空 路径",
      "文档",
      "本地",
      "Issue（链接不完整）",
      "[缺失](https://example.org/unfinished",
    ]) {
      await expect(app.press(`text:${label}`)).rejects.toThrow("no pressable view");
    }
    expect(app.openedUrls()).toEqual([]);
    for (const label of ["打开", "标题", "列表", "引用", "表头", "公式"])
      await app.press(`text:${label}`);
    await app.press("id:finish");
    await app.press("text:完成");
    expect(app.openedUrls()).toEqual([
      url,
      "https://example.org/a(b)",
      "https://example.org/list",
      "https://example.org/quote",
      "https://example.org/table",
      "https://example.org/math",
      url,
    ]);
  });
}
