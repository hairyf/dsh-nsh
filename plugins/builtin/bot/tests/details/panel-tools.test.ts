import { expect, open, test } from "nsh/test";

const fixture = "../fixtures/visual.fixture.tsx";
const desktop = {
  platform: "windows",
  width: 1456,
  height: 1080,
  colorScheme: "dark",
  reducedMotion: true,
} as const;
const add = "id:bot-detail-add";

test("Bot 详情：首次浏览、新建浏览器页、切换、关闭与重新打开详情", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-row-bot:cat");
  await app.press("id:bot-row-bot:cat");
  await app.waitFor("text:接入命令行工具需要注意什么？");
  await app.press("id:bot-details");
  await app.press(add);
  await app.waitFor("id:bot-browser-new");
  expect(app.shows("text:浏览器")).toBe(true);
  expect(app.shows("id:bot-side-new")).toBe(true);
  expect(app.shows("id:bot-worker-new")).toBe(false);
  await app.press("id:bot-browser-new");
  await app.waitFor("id:bot-tool-browser-1");
  await app.type("label:搜索或输入网址", "example.org");
  await app.press(add);
  await app.waitFor("text:新建浏览器页");
  await app.press("id:bot-browser-new");
  await app.waitFor("id:bot-tool-browser-2");
  await app.press("id:bot-tab-browser-1");
  expect(app.value("label:搜索或输入网址")).toBe("example.org");
  await app.hover("id:bot-tab-browser-1");
  await app.press("id:bot-close-browser-1");
  await app.waitFor("id:bot-tool-browser-2");
  await app.type("label:搜索或输入网址", "keep.example");
  await app.press("id:bot-close-details");
  await app.waitFor("id:bot-tool-browser-2", { state: "gone" });
  await app.press("id:bot-details");
  await app.waitFor("id:bot-tool-browser-2");
  expect(app.value("label:搜索或输入网址")).toBe("keep.example");
  await app.hover("id:bot-tab-browser-2");
  await app.press("id:bot-close-browser-2");
  await app.waitFor("id:bot-edit-settings");
  expect(app.shows("id:bot-tab-browser-1")).toBe(false);
});

const local = { ...desktop, host: { params: { localTools: true } } };

test("只读团队无法打开可写工具", async () => {
  const app = await open(fixture, {
    ...desktop,
    host: { params: { localTools: true, readOnly: true, workers: true, router: true } },
  });
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press(add);
  await app.waitFor("id:bot-side-new");
  for (const id of ["browser-new", "worker-new", "terminal-new", "files-open", "start-open"]) {
    expect(app.shows("id:bot-" + id)).toBe(false);
  }
});

test("在另一个 Bot 打开详情时不继承浏览器和终端", async () => {
  const app = await open(fixture, local);
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press(add);
  await app.press("id:bot-browser-new");
  await app.waitFor("id:bot-tool-browser-1");
  await app.press(add);
  await app.press("id:bot-terminal-new");
  await app.waitFor("id:bot-tool-terminal-2");
  await app.press("id:bot-row-bot:cat");
  await app.waitFor("text:接入命令行工具需要注意什么？");
  await app.press("id:bot-details");
  expect(app.shows("id:bot-tab-browser-1")).toBe(false);
  expect(app.shows("id:bot-tab-terminal-2")).toBe(false);
  await app.press(add);
  await app.press("id:bot-terminal-new");
  await app.waitFor("id:bot-tool-terminal-1");
});

test("详情：文件、开始页和终端使用 Bot 工作区，关闭终端可重新创建", async () => {
  const app = await open(fixture, local);
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press(add);
  await app.press("id:bot-files-open");
  await app.waitFor("text:hello.md");
  await app.press("text:hello.md");
  await app.waitFor("text:Bot document");
  await app.press(add);
  await app.press("id:bot-start-open");
  await app.waitFor("id:workspace-launcher");
  await app.press("id:workspace-launcher >> text:新建终端");
  await app.waitFor("id:bot-tool-terminal-3");
  await app.waitFor("id:terminal-output");
  const pane = app.layout("id:bot-tool-terminal-3")!;
  const output = app.layout("id:terminal-output")!;
  expect(output.x - pane.x).toBe(8);
  expect(output.y - pane.y).toBe(8);
  expect(pane.width - output.width).toBe(16);
  await app.hover("id:bot-tab-terminal-3");
  await app.press("id:bot-close-terminal-3");
  await app.waitFor("id:workspace-launcher");
  await app.press(add);
  await app.press("id:bot-terminal-new");
  await app.waitFor("id:bot-tool-terminal-4");
  await app.press(add);
  await app.press("id:bot-files-open");
  await app.waitFor("text:Bot document");
  expect(app.count("id:detail-files")).toBe(1);
});

test("关掉群详情后，迟到的目录响应不能在重新打开时启动终端", async () => {
  const app = await open(fixture, {
    ...desktop,
    host: { params: { localTools: true, delayedFolders: true } },
  });
  await app.waitFor("id:bot-row-room:tauri");
  await app.press("id:bot-row-room:tauri");
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press(add);
  await app.press("id:bot-terminal-new");
  await app.press("id:bot-close-details");
  await app.waitFor("id:bot-detail-pane", { state: "gone" });
  await app.press("id:bot-details");
  await app.wait(1300);
  expect(app.shows("id:bot-tab-terminal-1")).toBe(false);
  await app.press(add);
  await app.press("id:bot-terminal-new");
  await app.waitFor("id:bot-tool-terminal-2");
});

test("群详情只列工作区工具，使用团队目录", async () => {
  const app = await open(fixture, local);
  await app.waitFor("id:bot-row-room:tauri");
  await app.press("id:bot-row-room:tauri");
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press(add);
  await app.waitFor("id:bot-files-open");
  expect(app.shows("id:bot-browser-new")).toBe(false);
  expect(app.shows("id:bot-side-new")).toBe(false);
  expect(app.shows("id:bot-worker-new")).toBe(false);
  expect(app.shows("id:bot-terminal-new")).toBe(true);
  expect(app.shows("id:bot-start-open")).toBe(true);
  await app.press("id:bot-files-open");
  await app.waitFor("text:hello.md");
});

for (const platform of ["ios", "android"] as const) {
  test(platform + "：窄屏浏览器与侧边对话共用标签栏，远端不启动本机终端", async () => {
    const app = await open(fixture, {
      platform,
      width: 390,
      height: 844,
      colorScheme: platform === "ios" ? "light" : "dark",
      reducedMotion: true,
    });
    await app.waitFor("id:bot-main");
    await app.press("id:bot-main");
    await app.waitFor("id:bot-details");
    await app.press("id:bot-details");
    await app.press(add);
    await app.waitFor("text:新建浏览器页");
    expect(app.shows("id:bot-terminal-new")).toBe(false);
    await app.press("id:bot-browser-new");
    await app.waitFor("id:bot-tool-browser-1");
    expect(app.layout("label:搜索或输入网址")!.clipped).toBe(false);
    await app.press("id:bot-close-browser-1");
    await app.press("id:bot-side-tab-side-chief");
    await app.waitFor("id:bot-side-input");
  });
}
