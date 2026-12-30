import { expect, open, test } from "nsh/test";

const fixture = "./ssh-files.fixture.tsx";

for (const [width, colorScheme] of [
  [860, "light"],
  [340, "dark"],
] as const) {
  test(`SSH drops target the folder, sibling's parent and root at ${width}`, async () => {
    const app = await open(fixture, {
      platform: "windows",
      width,
      height: 660,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor("id:file-row-src");
    await app.dropFiles("id:file-row-src", ["file:///C:/drop/%E8%B5%84%E6%96%99%201.txt"]);
    await app.waitFor("id:file-row-src/资料 1.txt");
    await app.dropFiles("id:file-row-src/资料 1.txt", ["file:///C:/drop/sibling.md"]);
    await app.waitFor("id:file-row-src/sibling.md");
    await app.dropFiles("id:file-tree-drop", [
      "file:///C:/drop/hello.py",
      "file:///C:/drop/root.md",
    ]);
    await app.waitFor("id:file-row-root.md");
    expect(app.texts().some((s) => s.includes("已存在"))).toBe(true);
    expect(app.texts("id:log").join("").includes("local:")).toBe(false);
  });
}

test("an interrupted SSH drop does not upload the remaining files after reconnecting", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 860,
    height: 660,
    reducedMotion: true,
  });
  const log = () => app.texts("id:log").join("");
  await app.waitFor("id:file-row-hello.py");
  await app.dropFiles("id:file-tree-drop", [
    "file:///C:/drop/slow.txt",
    "file:///C:/drop/next.txt",
  ]);
  await app.waitUntil(() => log().includes("upload:slow.txt"));
  expect(app.enabled("id:ssh-upload")).toBe(false);
  await app.press("id:disconnect");
  await app.waitFor("text:连接已断开");
  await app.press("id:reconnect");
  await app.waitFor("id:file-row-hello.py");
  expect(log().includes("upload:next.txt")).toBe(false);
});

test("Files uses the SSH workspace identity before the transcript catches up and keeps versioned drafts", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 860,
    height: 660,
    reducedMotion: true,
  });
  await app.waitFor("text:hello.py");
  await app.waitFor("id:ssh-upload");
  expect(app.enabled("id:ssh-download")).toBe(false);
  expect(app.texts("id:detail-crumb-0")[0]).toBe("repo");
  await app.press("text:hello.py");
  await app.waitFor("id:ssh-editor");
  await app.waitUntil(() => app.enabled("id:ssh-download"));
  expect(app.shows("id:ssh-delete")).toBe(false);
  const upload = app.layout("id:ssh-upload")!;
  const download = app.layout("id:ssh-download")!;
  const more = app.layout("id:ssh-tree-actions")!;
  expect(upload.y === download.y && upload.x + upload.width <= download.x).toBe(true);
  expect(download.x + download.width <= more.x && more.x + more.width <= 861).toBe(true);
  await app.type("id:ssh-editor", "draft");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await app.dropFiles("id:file-tree-drop", [
    "file:///C:/drop/%2e%2e/out.txt",
    "file:///C:/drop/note.md",
  ]);
  await app.waitFor("id:file-row-note.md");
  expect(app.texts("id:log").join("").includes("upload:out.txt")).toBe(false);
  expect(app.texts("id:ssh-editor").join("").includes("draft")).toBe(true);
  expect(app.enabled("id:ssh-save")).toBe(true);
  await app.press("text:other.py");
  await app.waitUntil(() => app.texts("id:ssh-editor").join("").includes("print(43)"));
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-switch-file:hello.py");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await app.press("id:disconnect");
  await app.waitFor("text:连接已断开");
  expect(app.shows("id:detail-files")).toBe(false);
  await app.press("id:reconnect");
  await app.waitFor("id:ssh-editor");
  expect(app.enabled("id:ssh-save")).toBe(true);
  expect(app.texts("id:ssh-editor").join("").includes("draft")).toBe(true);
  await app.press("id:changed");
  await app.press("id:ssh-save");
  await app.waitFor("text:文件已在服务器上更改。请查看服务器版本，或另存为新文件。");
  expect(app.enabled("id:ssh-save")).toBe(true);
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-server-version");
  await app.waitFor("text:服务器版本（只读）");
  expect(app.shows("id:ssh-save")).toBe(false);
  expect(app.texts("id:ssh-editor").join("").includes("draft")).toBe(false);
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-switch-file:hello.py");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-save-copy");
  await app.waitFor("id:ssh-confirm");
  await app.press("id:ssh-confirm");
  await app.waitFor("text:hello.py.copy");
  expect(app.texts("id:log").join("").includes("local")).toBe(false);
});

test("Files uses the same breadcrumb and tree at narrow widths for SSH file operations", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 340,
    height: 560,
    reducedMotion: true,
  });
  await app.waitFor("text:hello.py");
  const pane = app.layout("id:detail-files")!,
    create = app.layout("id:ssh-new-file")!;
  expect(create.y + create.height <= pane.y + pane.height).toBe(true);
  await app.type("id:ssh-find-files", "oth");
  await app.waitUntil(() => !app.shows("text:hello.py"));
  await app.waitFor("text:other.py");
  await app.press("text:other.py");
  await app.waitFor("id:ssh-editor");
  for (const selector of [
    "id:detail-file-path",
    "id:ssh-file-actions",
    "id:ssh-search",
    "id:ssh-save",
    "label:文件树",
  ]) {
    const box = app.layout(selector)!;
    expect(box.x >= 0 && box.width > 0 && box.x + box.width <= 341).toBe(true);
  }
  await app.press("id:detail-crumb-0");
  await app.waitFor("id:ssh-find-files");
  await app.clear("id:ssh-find-files");
  await app.press("id:ssh-search");
  await app.type("id:ssh-search-input", "print");
  await app.press("id:ssh-search-go");
  await app.waitFor("text:1 个匹配项");
  await app.press("id:ssh-search");
  await app.waitFor("id:ssh-new-file");
  await app.press("id:ssh-new-file");
  await app.type("id:ssh-filename", "fresh.py");
  await app.press("id:ssh-confirm");
  await app.waitFor("id:ssh-editor");
  await app.press("label:文件树");
  await app.waitFor("id:ssh-tree-actions");
  await app.press("id:ssh-tree-actions");
  await app.waitFor("id:ssh-rename");
  await app.press("id:ssh-rename");
  await app.clear("id:ssh-filename");
  await app.type("id:ssh-filename", "after.py");
  await app.press("id:ssh-confirm");
  await app.waitFor("text:after.py");
  if (!app.shows("id:ssh-upload")) await app.press("label:文件树");
  await app.waitFor("id:ssh-tree-actions");
  await app.press("id:ssh-tree-actions");
  await app.waitFor("id:ssh-delete");
  await app.press("id:ssh-delete");
  await app.waitFor("text:删除远程文件");
  expect(app.texts("id:log").join("").includes("delete:after.py")).toBe(false);
  await app.press("id:ssh-confirm");
  await app.waitUntil(() => app.texts("id:log").join("").includes("delete:after.py"));
});

test("The compact SSH tree keeps transfers visible and groups creation in the menu", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 210,
    height: 540,
    reducedMotion: true,
  });
  await app.waitFor("id:ssh-tree-actions");
  const upload = app.layout("id:ssh-upload")!;
  const download = app.layout("id:ssh-download")!;
  const more = app.layout("id:ssh-tree-actions")!;
  expect(upload.x >= 0 && upload.x + upload.width <= download.x).toBe(true);
  expect(download.x + download.width <= more.x && more.x + more.width <= 211).toBe(true);
  expect(Math.abs(upload.y - more.y) < 3).toBe(true);
  expect(app.shows("id:ssh-new-file")).toBe(false);
  await app.press("id:ssh-tree-actions");
  await app.waitFor("id:ssh-new-folder");
  expect(app.shows("id:ssh-delete")).toBe(false);
  await app.press("id:ssh-new-file");
  await app.waitFor("id:ssh-filename");
});

test("An unpreviewable SSH search result can still be downloaded", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 340,
    height: 560,
    reducedMotion: true,
  });
  await app.waitFor("id:ssh-find-files");
  await app.type("id:ssh-find-files", "photo");
  await app.waitUntil(() => !app.shows("text:hello.py"));
  await app.waitFor("text:photo.png");
  await app.press("text:photo.png");
  await app.waitFor("text:无法预览此文件，请下载到本机后打开。");
  await app.waitUntil(() => app.enabled("id:ssh-download"));
  expect(app.shows("id:ssh-editor")).toBe(false);
});

test("Files supports quoting selected remote lines and saving edits before close", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 860,
    height: 660,
    reducedMotion: true,
  });
  await app.waitFor("text:hello.py");
  await app.press("text:hello.py");
  await app.waitFor("id:ssh-editor");
  await app.type("id:ssh-editor", "saved");
  await app.keyboard.press("mod+a");
  await app.keyboard.press("mod+l");
  await app.waitUntil(() => app.texts("id:quote").join("").includes("hello.py#L1"));
  await app.waitUntil(() => app.enabled("id:ssh-save"));
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-close-tab-hello.py");
  await app.waitFor("id:ssh-save-close");
  await app.press("id:ssh-save-close");
  await app.waitUntil(() => !app.shows("id:ssh-editor"));
  await app.press("text:hello.py");
  await app.waitUntil(() => app.texts("id:ssh-editor").join("").includes("saved"));
  expect(app.enabled("id:ssh-save")).toBe(false);
});

test("Workspace links open in SSH and switching back restores local file previews", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 860,
    height: 660,
    reducedMotion: true,
  });
  await app.waitFor("text:hello.py");
  await app.press("id:open-link");
  await app.waitFor("id:ssh-editor");
  await app.press("id:local");
  await app.waitFor("text:local.txt");
  expect(app.shows("id:ssh-editor")).toBe(false);
  expect(app.shows("id:ssh-new-file")).toBe(false);
  expect(app.shows("id:ssh-file-actions")).toBe(false);
  await app.press("text:local.txt");
  await app.waitFor("text:test");
  expect(app.texts("id:detail-crumb-0")[0]).toBe("local");
  expect(app.texts("id:log").join("")).toBe(
    "list:,read:hello.py,local:files/list,local:files/preview",
  );
});
