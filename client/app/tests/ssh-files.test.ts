import { expect, open, test } from "nsh/test";

const fixture = "./ssh-files.fixture.tsx";

for (const outcome of ["recover", "reject", "disconnect"] as const) {
  test("SSH save with lost reply: " + outcome + " preserves the draft without replay", async () => {
    const app = await open(fixture, { platform: "windows", width: 860, height: 660 });
    const state = () => app.texts("id:network").join("");
    await app.waitFor("text:hello.py");
    await app.press("text:hello.py");
    await app.waitFor("id:ssh-editor");
    await app.type("id:ssh-editor", "draft");
    await app.press("id:lose-reply");
    await app.press("id:ssh-save");
    await app.waitUntil(() => state() === "reconnecting");
    await app.type("id:ssh-editor", "offline");
    await app.press("id:" + outcome);
    if (outcome !== "recover") {
      await app.waitUntil(() => state() === "disconnected");
      if (outcome === "disconnect") await app.press("id:recover");
      await app.press("id:reconnect");
    }
    await app.waitUntil(() => state() === "connected");
    await app.waitFor("id:ssh-editor");
    expect(app.texts("id:ssh-editor").join("")).toContain("offline");
    expect(app.enabled("id:ssh-save")).toBe(true);
    const log = app.texts("id:log").join("");
    expect(log.split("write:hello.py").length).toBe(2);
    expect(log.split("recover:").length).toBe(2);
    await app.press("id:ssh-save");
    await app.waitFor("id:ssh-compare");
  });
}

test("SSH keeps an offline undo through recovery and comparison after a lost save reply", async () => {
  const app = await open(fixture, { platform: "windows", width: 860, height: 660 });
  const state = () => app.texts("id:network").join("");
  const editor = () => app.value("id:ssh-editor");
  await app.waitFor("text:merge.txt");
  await app.press("text:merge.txt");
  await app.waitFor("id:ssh-editor");
  const original = "one\nmiddle\nthree\nend\n";
  await app.clear("id:ssh-editor");
  await app.type("id:ssh-editor", "sent\nmiddle\nthree\nend\n");
  await app.press("id:lose-reply");
  await app.press("id:ssh-save");
  await app.waitUntil(() => state() === "reconnecting");
  await app.clear("id:ssh-editor");
  await app.type("id:ssh-editor", original);
  await app.press("id:recover");
  await app.waitUntil(() => state() === "connected");
  expect(editor()).toBe(original);
  expect(app.enabled("id:ssh-save")).toBe(true);
  const next = original + "more\n";
  await app.clear("id:ssh-editor");
  await app.type("id:ssh-editor", next);
  await app.press("id:ssh-save");
  await app.waitFor("id:ssh-compare");
  await app.press("id:ssh-compare");
  await app.waitFor("id:ssh-merge-apply");
  await app.press("id:ssh-merge-apply");
  await app.waitUntil(() => !app.shows("id:ssh-merge-dialog"));
  expect(editor()).toBe(next);
  await app.press("id:ssh-save");
  await app.waitFor("text:已保存");
  expect(editor()).toBe(next);
});

test("Files uses the SSH workspace identity before the transcript catches up and keeps versioned drafts", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 860,
    height: 660,
    reducedMotion: true,
  });
  await app.waitFor("text:hello.py");
  expect(app.texts("id:detail-crumb-0")[0]).toBe("repo");
  await app.press("text:hello.py");
  await app.waitFor("id:ssh-editor");
  await app.type("id:ssh-editor", "draft");
  await app.waitUntil(() => app.enabled("id:ssh-save"));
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
  await app.waitFor("id:ssh-compare");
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

test("SSH merge keeps edits on cancel, resolves each conflict and checks the reviewed version on save", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 920,
    height: 680,
    reducedMotion: true,
  });
  await app.waitFor("text:merge.txt");
  await app.press("text:merge.txt");
  await app.waitFor("id:ssh-editor");
  const draft = "local one\nmiddle\nlocal three\nend\n";
  const editor = () => app.value("id:ssh-editor");
  await app.clear("id:ssh-editor");
  await app.type("id:ssh-editor", draft);
  await app.press("id:changed");
  await app.press("id:ssh-save");
  await app.waitFor("id:ssh-compare");
  await app.press("id:ssh-compare");
  await app.waitFor("id:ssh-merge-diff");
  const box = app.layout("id:ssh-merge-diff")!;
  expect(box.width >= 760 && box.x >= 0 && box.x + box.width <= 920).toBe(true);
  expect(box.height > 0 && box.y >= 0 && box.y + box.height <= 680).toBe(true);
  const apply = app.layout("id:ssh-merge-apply")!;
  for (const name of ["server", "draft", "cancel"]) {
    const button = app.layout("id:ssh-merge-" + name)!;
    expect(Math.abs(button.y - apply.y)).toBeLessThan(1);
    expect(button.height).toBe(apply.height);
  }
  expect(Math.abs(app.layout("id:ssh-merge-server")!.x - box.x)).toBeLessThan(1);
  expect(Math.abs(apply.x + apply.width - box.x - box.width)).toBeLessThan(1);
  expect(app.texts("id:ssh-merge-diff").join("")).toContain("remote one");
  expect(app.texts("id:ssh-merge-diff").join("")).toContain("local one");
  await app.press("id:ssh-merge-server");
  expect(app.enabled("id:ssh-merge-apply")).toBe(false);
  await app.press("id:ssh-merge-cancel");
  expect(editor()).toBe(draft);
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-compare-file");
  await app.waitFor("id:ssh-merge-apply");
  await app.press("id:ssh-merge-toggle");
  expect(app.shows("id:ssh-merge-server")).toBe(false);
  expect(app.layout("id:ssh-merge-apply")!.x).toBe(apply.x);
  await app.press("id:ssh-merge-toggle");
  await app.press("id:ssh-merge-next");
  await app.press("id:ssh-merge-server");
  expect(app.enabled("id:ssh-merge-apply")).toBe(false);
  await app.press("id:ssh-merge-prev");
  await app.press("id:ssh-merge-draft");
  await app.press("id:ssh-merge-apply");
  const merged = "local one\nmiddle\nremote three\nend\nadded\n";
  await app.waitUntil(() => editor() === merged);
  expect(app.texts("id:log").join("").split("write:merge.txt").length).toBe(2);
  await app.press("id:changed");
  await app.press("id:ssh-save");
  await app.waitFor("id:ssh-compare");
  expect(editor()).toBe(merged);
  await app.press("id:ssh-compare");
  await app.waitFor("id:ssh-merge-apply");
  expect(app.enabled("id:ssh-merge-apply")).toBe(true);
  await app.press("id:ssh-merge-apply");
  await app.waitUntil(() => editor() === merged + "added\n");
  await app.press("id:ssh-save");
  await app.waitFor("text:已保存");
  const reads = () => app.texts("id:log").join("").split("read:merge.txt").length;
  const before = reads();
  await app.press("id:ssh-reload-file");
  await app.waitUntil(() => reads() > before);
  expect(editor()).toBe(merged + "added\n");
});

test("SSH merge actions fit a narrow touch screen", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 340,
    height: 560,
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.waitFor("text:merge.txt");
  await app.press("text:merge.txt");
  await app.waitFor("id:ssh-editor");
  await app.clear("id:ssh-editor");
  await app.type("id:ssh-editor", "draft\nmiddle\nthree\nend\n");
  await app.press("id:changed");
  await app.press("id:ssh-file-actions");
  await app.press("id:ssh-close-tab-merge.txt");
  await app.waitFor("id:ssh-save-close");
  await app.press("id:ssh-save-close");
  await app.waitFor("id:ssh-compare");
  await app.press("id:ssh-compare");
  await app.waitFor("id:ssh-merge-apply");
  for (const name of ["toggle", "diff", "server", "draft", "cancel", "apply"]) {
    const box = app.layout("id:ssh-merge-" + name)!;
    expect(box.x >= 0 && box.width > 0 && box.x + box.width <= 341).toBe(true);
    expect(box.y >= 0 && box.height > 0 && box.y + box.height <= 561).toBe(true);
  }
  const draft = app.layout("id:ssh-merge-draft")!;
  const cancel = app.layout("id:ssh-merge-cancel")!;
  expect(draft.y + draft.height).toBeLessThan(cancel.y);
  expect(cancel.y).toBe(app.layout("id:ssh-merge-apply")!.y);
  await app.press("id:ssh-merge-draft");
  await app.press("id:ssh-merge-apply");
  await app.waitUntil(
    () => app.value("id:ssh-editor") === "draft\nmiddle\nremote three\nend\nadded\n",
  );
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
  await app.waitFor("id:ssh-rename");
  await app.press("id:ssh-rename");
  await app.clear("id:ssh-filename");
  await app.type("id:ssh-filename", "after.py");
  await app.press("id:ssh-confirm");
  await app.waitFor("text:after.py");
  if (!app.shows("id:ssh-delete")) await app.press("label:文件树");
  await app.waitFor("id:ssh-delete");
  await app.press("id:ssh-delete");
  await app.press("id:ssh-confirm");
  await app.waitUntil(() => app.texts("id:log").join("").includes("delete:after.py"));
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
