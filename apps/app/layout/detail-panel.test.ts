import { expect, open, test } from "nsh/test";

const fixture = "./detail-panel.fixture.tsx";
const desktop = { platform: "windows", width: 1280, height: 800 } as const;
const collapse = "id:panel-collapse", expand = "id:chat-panel-key";
const panel = "id:session-detail-panel", input = "id:app-composer-input";

test("desktop: preview, paste, remove and send attachments without touching the clipboard", async () => {
  const app = await open("./attachments.fixture.tsx", { ...desktop, reducedMotion: true });
  await app.waitFor("id:attachment-image-sunset");
  await app.waitFor("id:session-running");
  await app.press("id:attachment-image-sunset");
  await app.waitFor("id:image-viewer");
  await app.press("label:Close");
  await app.waitUntil(() => !app.shows("id:image-viewer"));
  await app.paste(input, { files: ["apps/app/layout/sunset.test.png"] });
  await app.waitFor("id:draft-thumbnail-0");
  await app.press("id:draft-remove-0");
  await app.waitUntil(() => !app.shows("id:draft-files"));
  app.onPick(() => [{ name: "notes.pdf", type: "application/pdf", data: new Uint8Array([37,80,68,70]) }]);
  await app.press("id:app-composer-plus");
  expect(app.shows("text:提及文件")).toBe(false);
  await app.press("text:选择文件");
  await app.waitFor("text:notes.pdf");
  await app.paste(input, { files: ["apps/app/layout/sunset.test.png"] });
  await app.waitFor("id:draft-thumbnail-1");
  await app.press("id:app-composer-send");
  await app.waitUntil(() => !app.shows("id:draft-files"));
  await app.paste(input, { text: "once" });
  await app.waitUntil(() => app.value(input) === "once");
});

test("desktop: one click reveals a recorded thought and counts are not fabricated", async () => {
  const app = await open("./reasoning.fixture.tsx", { ...desktop, height: 940, reducedMotion: true });
  await app.waitFor("id:work-tp10");
  const body = "id:app-thought-body-tp10";
  expect(app.shows(body)).toBe(false);
  expect(app.shows("id:app-thought-count-msg-22")).toBe(true);
  expect(app.shows("id:app-thought-count-msg-32")).toBe(false);
  await app.press("id:work-tp10");
  await app.waitFor(body);
  expect(app.shows("id:app-thought-count-msg-12")).toBe(false);
  await app.press("id:work-tp10");
  await app.waitUntil(() => !app.shows(body));
  expect(app.shows("id:app-msg-msg-12")).toBe(true);
});

test("archive returns to a draft only after the active conversation is archived", async () => {
  const app = await open("./archive.fixture.tsx", { ...desktop, reducedMotion: true });
  await app.waitFor(panel);
  await app.waitFor("id:account-avatar");
  expect(app.shows("label:Example")).toBe(true);
  await app.type(input, "keep this with the original");
  for (const title of ["Rejected archive", "Other conversation", "Selected conversation"]) {
    await app.hover(`role:treeitem[${title}]`);
    await app.press("label:Conversation actions");
    await app.press("id:session-archive");
    if (title !== "Selected conversation") {
      expect(app.shows(panel)).toBe(true);
      expect(app.value(input)).toBe("keep this with the original");
    }
  }
  await app.waitFor("id:app-chat-empty");
  expect(app.shows(panel)).toBe(false);
  expect(app.value(input)).toBe("");
  expect(app.shows("text:Selected conversation")).toBe(false);
  expect(app.shows("text:Rejected archive")).toBe(true);
});

test("native desktop: the corner key stays put through rapid reversals and preserves the draft", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: false, clock: {} });
  await app.waitFor(collapse);
  await app.type(input, "unsent");
  await app.press("id:detail-tab-progress");
  const position = app.layout(collapse);
  const workspace = app.layout("id:dsh-nsh-sidebar");
  expect(position?.width).toBe(44);
  expect(position?.height).toBe(44);
  expect(app.layout(panel)?.width).toBe(360);
  expect(app.accessibility(collapse)?.expanded).toBe(true);
  const clock = app.clock!;
  clock.pause();
  await app.press(collapse);
  await clock.runFor(75);
  expect(app.layout(expand)).toEqual(position);
  expect(app.accessibility(expand)?.expanded).toBe(false);
  await app.press(expand);
  await clock.runFor(55);
  await app.press(collapse);
  await clock.runFor(70);
  await app.press(expand);
  await clock.runFor(440);
  expect(app.layout(collapse)).toEqual(position);
  expect(app.count(panel)).toBe(1);
  expect(app.accessibility("id:detail-tab-progress")?.selected).toBe(true);
  await app.press(collapse);
  await clock.runFor(440);
  expect(app.shows("id:session-detail")).toBe(false);
  expect(app.layout("id:dsh-nsh-sidebar")).toEqual(workspace);
  expect(app.layout(expand)).toEqual(position);
  await app.press("id:chat-title-pill");
  await clock.runFor(440);
  clock.resume();
  expect(app.count(panel)).toBe(1);
  expect(app.accessibility("id:detail-tab-progress")?.selected).toBe(true);
  expect(app.value(input)).toBe("unsent");
});

test("native desktop: reduced motion, folded rail and narrow detail entry", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true, storage: { layout_detail_panel_open: "false" } });
  await app.waitFor(expand);
  await app.press(expand);
  expect(app.shows(panel)).toBe(true);
  await app.press(collapse);
  expect(app.shows("id:session-detail")).toBe(false);
  await app.press("id:desktop-fold");
  expect(app.shows("id:app-nav-agents")).toBe(false);
  expect(app.shows("id:app-nav-settings")).toBe(true);
  await app.setViewport(720, 800);
  expect(app.shows(expand)).toBe(false);
  await app.press("id:chat-title-pill");
  await app.waitFor("id:session-detail");
  expect(app.shows(panel)).toBe(false);
  await app.setViewport(1280, 800);
  await app.waitFor(collapse);
  await app.press(collapse);
  await app.setViewport(390, 844);
  expect(app.shows(expand)).toBe(false);
  await app.press("id:chat-title-pill");
  await app.waitFor("id:session-detail");
  expect(app.shows(panel)).toBe(false);
});

test("native desktop: terminal opens inside the right detail sidebar without a separate input box", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true });
  await app.waitFor(panel);
  await app.press("id:detail-terminal");
  await app.waitFor("id:terminal-pane");
  expect(app.shows(panel)).toBe(true);
  expect(app.shows("id:terminal-output")).toBe(true);
  expect(app.shows("id:terminal-command")).toBe(false);
  await app.press("id:terminal-shells");
  await app.waitFor("id:terminal-rename");
  await app.keyboard.press("escape");
  await app.press("id:terminal-new");
  await app.waitUntil(() => app.count("role:tab") === 2);
  await app.setViewport(950, 800);
  expect(app.shows(panel)).toBe(true);
  expect(app.shows("id:terminal-output")).toBe(true);
  await app.press("id:terminal-back");
  await app.waitFor("id:detail-tab-trajectory");
  await app.press("id:detail-terminal");
  await app.waitFor("id:terminal-output");
  expect(app.count("role:tab")).toBe(2);
  const first = "id:terminal-pane >> role:button >> nth=1";
  const selected = "role:tab >> nth=0";
  await app.press(first);
  await app.waitUntil(() => app.count("role:tab") === 1);
  expect(app.accessibility(selected)?.selected).toBe(true);
  await app.press("id:terminal-new");
  await app.waitUntil(() => app.count("role:tab") === 2);
  await app.press("id:terminal-pane >> role:button >> nth=2");
  await app.waitUntil(() => app.count("role:tab") === 1);
  expect(app.accessibility(selected)?.selected).toBe(true);
  await app.press(first);
  await app.waitUntil(() => app.count("role:tab") === 0);
  expect(app.shows("id:terminal-output")).toBe(false);
  await app.press("id:terminal-new");
  await app.waitFor("id:terminal-output");
});

test("desktop: the only model selector follows permissions even in a narrow window", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true });
  await app.waitFor("id:chat-model");
  for (const width of [1280, 950, 720]) {
    await app.setViewport(width, 800);
    const model = app.layout("id:chat-model")!, permission = app.layout("id:chat-permission")!;
    expect(app.count("id:chat-model")).toBe(1);
    expect(model.y).toBe(permission.y);
    expect(model.height).toBe(34);
    expect(model.x >= permission.x + permission.width && model.x + model.width <= width).toBe(true);
    expect(model.y < app.layout(input)!.y).toBe(true);
  }
  await app.press("id:chat-model");
  await app.waitUntil(() => app.shows("label:Filter choices") || app.shows("label:输入关键词筛选"));
});

test("compact terminal: accessory keys remain above the keyboard and Back returns to chat", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:chat-title-pill");
  expect(app.count("id:chat-model")).toBe(1);
  expect(app.layout("id:chat-model")!.y).toBe(app.layout("id:chat-title-pill")!.y);
  await app.press("id:chat-title-pill");
  await app.waitFor("id:detail-terminal");
  await app.press("id:detail-terminal");
  await app.waitFor("id:terminal-mobile-keys");
  await app.setKeyboardHeight(310);
  const bar = app.layout("id:terminal-mobile-keys")!;
  expect(bar.y + bar.height <= 534).toBe(true);
  expect(app.layout("id:terminal-output")!.height > 200).toBe(true);
  await app.press("id:terminal-back");
  await app.waitFor(input);
});

test("desktop: share dialogs preserve the draft without sending or applying", async () => {
  const app = await open("./attachments.fixture.tsx", { ...desktop, reducedMotion: true });
  await app.waitFor(input);
  await app.type(input, "keep my draft");
  for (const [label, id] of [["导入配置", "config-import"], ["托管分享", "hosted-share"]]) {
    await app.press("id:app-composer-plus");
    await app.waitFor("text:" + label);
    await app.press("text:" + label);
    await app.waitFor("id:" + id);
    expect(app.layout("id:" + id)!.height > 100).toBe(true);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:" + id));
    expect(app.value(input)).toBe("keep my draft");
  }
});
