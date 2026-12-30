import { expect, open, test } from "nsh/test";

const fixture = "./attachments.fixture.tsx";
const host = { params: { documents: true, find: true } };
const desktop = { platform: "windows", width: 1440, height: 900, reducedMotion: true, host } as const;
const input = "id:app-composer-input";
const field = "id:chat-find-input";

for (const [width, colorScheme] of [[1440, "light"], [540, "dark"]] as const) {
  test("chat find steps through each occurrence and keeps the draft " + width, async () => {
    const app = await open(fixture, { ...desktop, width, colorScheme });
    await app.waitFor(input);
    await app.type(input, "保留我的草稿");
    const before = app.layout("id:app-message-list");
    await app.keyboard.press("mod+f");
    await app.waitFor(field);
    expect(app.layout("id:chat-find")!.height).toBe(46);
    await app.type(field, "简历");
    await app.waitFor("text:1 个结果，共 3 个结果");
    const active = app.spanStyle("id:app-msg-sample >> text:简历 >> nth=1").backgroundColor;
    expect(!!active).toBe(true);
    expect(app.layout("id:chat-find")!.height).toBe(82);
    expect(app.layout("id:app-message-list")!.height).toBe(before!.height);
    await app.keyboard.press("enter");
    await app.waitFor("text:2 个结果，共 3 个结果");
    const other = app.spanStyle("id:app-msg-sample >> text:简历 >> nth=1").backgroundColor;
    expect(!!other && other !== active).toBe(true);
    await app.keyboard.press("shift+enter");
    await app.waitFor("text:1 个结果，共 3 个结果");
    await app.press("id:chat-find-prev");
    await app.waitFor("text:3 个结果，共 3 个结果");
    await app.press("id:chat-find-next");
    await app.waitFor("text:1 个结果，共 3 个结果");
    await app.keyboard.press("escape");
    await app.waitFor(field, { state: "gone" });
    expect(app.value(input)).toBe("保留我的草稿");
    await app.keyboard.press("mod+f");
    await app.waitFor(field);
    await app.type(field, "missing");
    await app.waitFor("text:没有结果");
    await app.press("id:switch");
    await app.waitFor(field, { state: "gone" });
  });
}

test("a chat body result opens the matching turn after switching sessions", async () => {
  const app = await open(fixture, { ...desktop, host: { params: { ...host.params, jump: true } } });
  await app.waitFor(input);
  await app.keyboard.press("mod+k");
  const search = "label:搜索会话、工作区、文件、设置和功能";
  await app.waitFor(search);
  await app.type(search, "简历");
  await app.waitFor("id:search-hit-other");
  await app.press("id:search-hit-other");
  await app.waitFor("id:app-msg-other-answer");
  await app.waitFor("text:2 个结果，共 2 个结果");
  expect(app.value(field)).toBe("简历");
  await app.press("id:chat-find-close");
  await app.waitFor(field, { state: "gone" });
});

test("unified search opens a workspace text match in the Files editor", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(input);
  await app.keyboard.press("mod+k");
  await app.waitFor("label:搜索会话、工作区、文件、设置和功能");
  await app.type("label:搜索会话、工作区、文件、设置和功能", "简历");
  await app.waitFor("text:文件名");
  await app.waitFor("text:文件正文");
  await app.press("text:docs/example.md:2");
  await app.waitFor("id:file-preview-source");
});
