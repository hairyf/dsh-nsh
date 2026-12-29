import { expect, open, test } from "nsh/test";

const fixture = "./attachments.fixture.tsx";
const desktop = { platform: "windows", width: 1440, height: 900, reducedMotion: true } as const;
const host = { params: { documents: true } };
const preview = "id:file-preview-document";
const input = "id:app-composer-input";

for (const [platform, width, colorScheme] of [
  ["windows", 1440, "light"], ["windows", 540, "dark"], ["android", 390, "light"], ["ios", 390, "dark"],
] as const) {
  test("sent Chinese DOCX opens in Files on " + platform + " " + width, async () => {
    const app = await open(fixture, { ...desktop, platform, width, colorScheme, host });
    await app.waitFor(input);
    await app.type(input, "未发送");
    await app.press("id:attachment-file-resume");
    await app.waitFor(preview);
    expect(app.texts(preview)).toContain("中文文档 resume");
    expect(app.accessibility("id:detail-tab-files")?.selected).toBe(true);
    if (width === 1440) expect(app.layout(preview)!.x > app.layout(input)!.x).toBe(true);
    else await app.press("id:workspace-close");
    await app.waitFor(input);
    expect(app.value(input)).toBe("未发送");
  });
}

test("a document without a workspace still opens and closes in Files", async () => {
  const app = await open(fixture, { ...desktop, host: { params: { documents: true, noWorkspace: true } } });
  await app.press("id:attachment-file-resume");
  await app.waitFor(preview);
  expect(app.shows("id:detail-choose-file")).toBe(false);
  await app.hover("id:detail-tab-files");
  await app.press("id:detail-close-files");
  await app.waitFor(preview, { state: "gone" });
  await app.press("id:attachment-file-resume");
  await app.waitFor("text:中文文档 resume");
});

test("retry, late response, switching documents and switching sessions", async () => {
  const app = await open(fixture, { ...desktop, host });
  await app.press("id:attachment-file-slow");
  await app.waitFor("id:file-preview-loading");
  await app.press("id:attachment-file-retry");
  await app.waitFor("text:当前设备无法读取此附件。");
  await app.press("id:file-preview-retry");
  await app.waitFor("text:中文文档 retry");
  await app.press("id:release");
  expect(app.texts(preview)).toContain("中文文档 retry");
  await app.press("id:attachment-file-resume");
  await app.waitFor("text:中文文档 resume");
  expect(app.shows("text:中文文档 slow")).toBe(false);
  await app.press("id:attachment-file-slow");
  await app.waitFor("id:file-preview-loading");
  await app.press("id:switch");
  await app.press("id:release");
  await app.waitFor(input);
  expect(app.shows(preview)).toBe(false);
});

test("assistant workspace links and artifacts use the same Files tab", async () => {
  const app = await open(fixture, { ...desktop, host });
  await app.press("text:预算表");
  await app.waitFor("id:file-preview-table");
  await app.press("id:artifact-file-slides");
  await app.waitFor("text:幻灯片");
  expect(app.count("id:detail-tab-files")).toBe(1);
  await expect(app.press("text:越界")).rejects.toThrow("no pressable view");
  expect(app.openedUrls()).toEqual([]);
});

test("desktop settings apply the default app choice only to workspace links", async () => {
  const app = await open(fixture, { ...desktop, height: 1080, host });
  await app.waitFor(input);
  await app.press("id:app-nav-settings");
  const behavior = "id:work-pref-fileLinkOpenBehavior";
  await app.press(behavior);
  await app.waitFor("id:work-option-auto");
  await app.waitFor("id:work-option-inline_preview");
  await app.press("id:work-option-external_app");
  await app.waitFor(behavior + " >> text:始终用系统默认应用打开");
  await app.press("id:settings-back-to-app");
  await app.press("text:预算表");
  await app.waitFor("text:已在系统文件管理器中显示。");
  expect(app.shows("id:file-preview-table")).toBe(false);
  await app.press("id:attachment-file-resume");
  await app.waitFor(preview);
});

for (const [autoOpen, expected] of [
  ["legacy", "id:file-preview-table"],
  ["success", "text:已用系统默认应用打开。"],
  ["failure", "text:无法使用系统默认应用打开文件。"],
] as const) {
  test("missing preference defaults to automatic routing on desktop: " + autoOpen, async () => {
    const app = await open(fixture, { ...desktop, host: { params: { documents: true, autoOpen } } });
    await app.press("text:预算表");
    await app.waitFor(expected);
    expect(app.shows("id:file-preview-table")).toBe(autoOpen === "legacy");
  });
}

test("mobile keeps workspace links in the panel and omits desktop opening preferences", async () => {
  const app = await open(fixture, { ...desktop, platform: "android", width: 390, height: 844,
    host: { params: { documents: true, autoOpen: "success" } } });
  await app.press("text:预算表");
  await app.waitFor("id:file-preview-table");
  await app.press("id:workspace-close");
  await app.waitFor(input);
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-settings");
  await app.press("id:settings-entry-display");
  await app.waitFor("id:app-settings-display-page");
  expect(app.shows("id:work-pref-fileLinkOpenBehavior")).toBe(false);
});

test("draft files use the native preview bridge and release the preview on removal", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(input);
  app.onPick(() => [{ name: "草稿.md", type: "text/markdown", data: new Uint8Array([35, 32, 78, 83, 72]) }]);
  await app.press("id:app-composer-plus");
  await app.press("text:选择文件");
  await app.waitFor("id:draft-preview-0");
  await app.press("id:draft-preview-0");
  await app.waitFor("id:file-preview-markdown");
  expect(app.texts("id:file-preview-markdown")).toContain("NSH");
  await app.press("text:源码");
  await app.waitFor("id:detail-files >> label:草稿.md");
  await app.press("text:预览");
  await app.waitFor("id:file-preview-markdown");
  await app.press("id:draft-remove-0");
  await app.waitFor("id:file-preview-markdown", { state: "gone" });
});
