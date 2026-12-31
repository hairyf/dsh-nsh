import { expect, open, test } from "nsh/test";

test("浏览器任务自动打开当前 Bot 的标签，停止时同时中断子代理和 Bot", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    width: 1456,
    height: 1080,
    reducedMotion: true,
    host: { params: { browserTask: true, localTools: true } },
  });
  await app.waitFor("id:browser-stop", { timeout: 12000 });
  await app.press("id:browser-stop");
  await app.waitFor("id:browser-stop", { state: "gone" });
  expect(app.shows("id:bot-tool-browser-1")).toBe(true);
});

test("详情：文件引用只添加到当前 Bot 草稿", async () => {
  const app = await open("../fixtures/visual.fixture.tsx", {
    width: 1456,
    height: 1080,
    colorScheme: "dark",
    reducedMotion: true,
    host: { params: { localTools: true } },
  });
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press("id:bot-detail-add");
  await app.press("id:bot-files-open");
  await app.waitFor("text:sample.txt");
  await app.press("text:sample.txt");
  await app.waitFor("id:file-preview-source");
  await app.drag("id:file-preview-source", { x: 0, y: -120 });
  await app.waitFor("text:引用  Ctrl+L");
  await app.press("text:引用  Ctrl+L");
  await app.waitFor("id:bot-quote-0");
  expect(app.texts("id:bot-quote-0").join("")).toContain("sample.txt#L");
  await app.press("id:bot-row-bot:cat");
  await app.waitFor("text:接入命令行工具需要注意什么？");
  expect(app.shows("id:bot-quote-0")).toBe(false);
});
