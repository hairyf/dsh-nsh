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
  await app.paste(input, { files: ["client/app/tests/sunset.test.png"] });
  await app.waitFor("id:draft-thumbnail-0");
  await app.press("id:draft-remove-0");
  await app.waitUntil(() => !app.shows("id:draft-files"));
  app.onPick(() => [{ name: "notes.pdf", type: "application/pdf", data: new Uint8Array([37,80,68,70]) }]);
  await app.press("id:app-composer-plus");
  expect(app.shows("text:提及文件")).toBe(false);
  await app.press("text:选择文件");
  await app.waitFor("text:notes.pdf");
  await app.paste(input, { files: ["client/app/tests/sunset.test.png"] });
  await app.waitFor("id:draft-thumbnail-1");
  await app.press("id:app-composer-send");
  await app.waitUntil(() => !app.shows("id:draft-files"));
  await app.paste(input, { text: "once" });
  await app.waitUntil(() => app.value(input) === "once");
});

test("desktop: paste at 5000 UTF-16 units preserves the draft and restores at the caret", async () => {
  const app = await open("./attachments.fixture.tsx", { ...desktop, colorScheme: "light", reducedMotion: true });
  await app.waitFor(input);
  const short = "文".repeat(4999);
  await app.paste(input, { text: short });
  await app.waitUntil(() => app.value(input) === short);
  expect(app.shows("id:draft-files")).toBe(false);
  await app.clear(input);
  await app.type(input, "ABC");
  const text = "🧪".repeat(2500);
  await app.paste(input, { text });
  await app.waitFor("text:在文本框中显示");
  expect(app.value(input)).toBe("ABC");
  await app.press("id:draft-pasted-text-0");
  await app.waitUntil(() => !app.shows("id:draft-files"));
  expect(app.value(input) === "ABC" + text).toBe(true);
});

test("desktop: paste falls back to the editor when all four attachment slots are taken", async () => {
  const app = await open("./attachments.fixture.tsx", { ...desktop, reducedMotion: true });
  await app.waitFor(input);
  const text = "abcde".repeat(1000);
  for (let i = 0; i < 4; i++) {
    await app.paste(input, { text });
    await app.waitFor("id:draft-pasted-text-" + i);
  }
  await app.paste(input, { text });
  await app.waitUntil(() => app.value(input) === text);
  expect(app.shows("id:draft-pasted-text-4")).toBe(false);
});

for (const platform of ["windows", "android"] as const) test(platform + ": dark narrow composer sends and removes pasted text files", async () => {
  const app = await open("./attachments.fixture.tsx", { platform, width: 390, height: 844, colorScheme: "dark", reducedMotion: true });
  await app.waitFor(input);
  await app.paste(input, { text: "a".repeat(25001) });
  await app.waitFor("text:粘贴的文本");
  expect(app.shows("text:在文本框中显示")).toBe(false);
  await app.paste(input, { text: "test\n".repeat(1000) });
  await app.waitFor("text:在文本框中显示");
  await app.press("id:draft-remove-0");
  await app.waitUntil(() => !app.shows("id:draft-file-1"));
  expect(app.shows("text:在文本框中显示")).toBe(true);
  expect(app.value(input)).toBe("");
  await app.press("id:app-composer-send");
  await app.waitUntil(() => !app.shows("id:draft-files"));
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
  await app.waitFor("id:app-nav-devices");
  expect(app.shows("text:Connected")).toBe(true);
  await app.type(input, "keep this with the original");
  for (const title of ["Rejected archive", "Other conversation", "Selected conversation"]) {
    await app.hover(`role:treeitem[${title}]`);
    await app.press("id:session-archive-inline");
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
  await app.press("id:workspace-new-tab");
  await app.press("label:More");
  await app.press("text:Progress");
  await app.waitFor("id:detail-tab-progress");
  // The native animation can leave a fractional x (e.g. 1139.99988 instead of 1140).
  const position = app.layout(collapse)!;
  const expectPosition = (id: string) => {
    const frame = app.layout(id)!;
    expect(Math.abs(frame.x - position.x)).toBeLessThan(0.001);
    expect({ ...frame, x: position.x }).toEqual(position);
  };
  const workspace = app.layout("id:dsh-nsh-sidebar");
  expect(position?.width).toBe(28);
  expect(position?.height).toBe(28);
  const width = app.layout(panel)!.width;
  expect(width >= 360 && width <= desktop.width - 332).toBe(true);
  expect(app.accessibility(collapse)?.expanded).toBe(true);
  const clock = app.clock!;
  clock.pause();
  await app.press(collapse);
  await clock.runFor(75);
  expectPosition(expand);
  expect(app.accessibility(expand)?.expanded).toBe(false);
  await app.press(expand);
  await clock.runFor(55);
  await app.press(collapse);
  await clock.runFor(70);
  await app.press(expand);
  await clock.runFor(440);
  expectPosition(collapse);
  expect(app.count(panel)).toBe(1);
  expect(app.accessibility("id:detail-tab-progress")?.selected).toBe(true);
  await app.press(collapse);
  await clock.runFor(440);
  expect(app.shows("id:session-detail")).toBe(false);
  expect(app.layout("id:dsh-nsh-sidebar")).toEqual(workspace);
  expectPosition(expand);
  await app.press("id:chat-title-pill");
  await clock.runFor(440);
  clock.resume();
  expect(app.count(panel)).toBe(1);
  expect(app.accessibility("id:detail-tab-progress")?.selected).toBe(true);
  expect(app.value(input)).toBe("unsent");
});

test("native desktop: reduced motion, hidden sidebar and narrow detail entry", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true, storage: { layout_detail_panel_open: "false" } });
  await app.waitFor(expand);
  await app.press(expand);
  expect(app.shows(panel)).toBe(true);
  await app.press(collapse);
  expect(app.shows("id:session-detail")).toBe(false);
  await app.press("id:desktop-fold");
  expect(app.shows("id:app-nav-agents")).toBe(false);
  expect(app.shows("id:app-nav-settings")).toBe(false);
  expect(app.layout("id:app-main-surface")!.x).toBe(0);
  await app.setViewport(720, 800);
  await app.press(expand);
  await app.waitFor(panel);
  await app.setViewport(1280, 800);
  await app.waitFor(collapse);
  await app.setViewport(950, 800);
  expect(app.shows(panel)).toBe(true);
  await app.setViewport(720, 800);
  expect(app.shows(panel)).toBe(true);
  await app.press(collapse);
  await app.setViewport(390, 844);
  await app.press(expand);
  await app.waitFor("id:session-detail");
  expect(app.shows(panel)).toBe(false);
});

test("native desktop: terminal opens inside the right detail sidebar without a separate input box", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true });
  await app.waitFor(panel);
  const spawn = async (id: number) => {
    await app.press("id:workspace-new-tab");
    await app.press("id:launcher-shells");
    await app.press("text:fixture-shell");
    await app.waitFor("id:detail-tab-terminal-" + id);
    await app.waitFor("id:terminal-output");
  };
  const close = async (id: number) => {
    const tab = "id:detail-tab-terminal-" + id;
    const remove = "id:detail-close-terminal-" + id;
    await app.hover("id:workspace-new-tab");
    expect(app.shows(remove)).toBe(false);
    await app.hover(tab);
    await app.hover(remove);
    await app.press(remove);
    await app.waitUntil(() => !app.shows(tab));
  };
  await app.press("id:workspace-new-tab");
  await app.press("text:Review");
  await app.waitFor("id:detail-tab-changes");
  await spawn(1);
  expect(app.shows(panel)).toBe(true);
  expect(app.shows("id:terminal-command")).toBe(false);
  await spawn(2);
  await app.setViewport(900, 800);
  expect(app.shows(panel)).toBe(true);
  expect(app.shows("id:terminal-output")).toBe(true);
  await app.press("id:desktop-fold");
  expect(app.shows("id:app-mobile-drawer")).toBe(false);
  expect(app.layout("id:app-main-surface")!.x).toBe(0);
  expect(app.shows("id:terminal-output")).toBe(true);
  await app.press("id:desktop-fold");
  await app.setViewport(1280, 800);
  await app.press("id:detail-tab-changes");
  await app.waitUntil(() => !app.shows("id:terminal-output"));
  await app.press("id:detail-tab-terminal-1");
  await app.waitFor("id:terminal-output");
  await close(1);
  expect(app.accessibility("id:detail-tab-terminal-2")?.selected).toBe(true);
  await spawn(3);
  await close(3);
  expect(app.accessibility("id:detail-tab-terminal-2")?.selected).toBe(true);
  await close(2);
  expect(app.shows("id:terminal-output")).toBe(false);
  await spawn(4);
});

test("desktop: the only model selector follows permissions even in a narrow window", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true });
  await app.waitFor("id:chat-model");
  for (const width of [1280, 950, 720]) {
    await app.setViewport(width, 800);
    const model = app.layout("id:chat-model")!, permission = app.layout("id:chat-permission")!;
    expect(app.count("id:chat-model")).toBe(1);
    expect(model.y).toBe(permission.y);
    expect(model.height).toBe(28);
    expect(model.x >= permission.x + permission.width && model.x + model.width <= width).toBe(true);
    const editor = app.layout(input)!;
    const surface = app.layout("id:app-composer-surface")!;
    expect(model.y > editor.y + editor.height).toBe(true);
    expect(model.y + model.height <= surface.y + surface.height).toBe(true);
    expect(app.layout("id:app-composer-plus")!.width).toBe(32);
    expect(app.layout("id:app-composer-send")!.width).toBe(32);
  }
  await app.press("id:chat-model");
  await app.press("id:chat-model-options");
  await app.waitUntil(() => app.shows("label:Filter choices") || app.shows("label:输入关键词筛选"));
});

test("narrow desktop terminal: only the hovered session exposes its close button", async () => {
  const app = await open(fixture, { ...desktop, width: 720, colorScheme: "dark", reducedMotion: true });
  await app.waitFor("id:app-composer-plus");
  await app.press("id:app-composer-plus");
  await app.press("text:Terminal");
  await app.waitFor("id:terminal-tab-1");
  await app.press("id:terminal-new");
  const first = "id:terminal-tab-1", second = "id:terminal-tab-2";
  const close1 = "id:terminal-close-1", close2 = "id:terminal-close-2";
  await app.waitFor(second);
  await app.hover("id:terminal-new");
  expect(app.accessibility(second)?.selected).toBe(true);
  expect(app.shows(close2)).toBe(false);
  const bounds = app.layout(second);
  await app.hover(second);
  await app.hover(close2);
  expect(app.layout(second)).toEqual(bounds);
  await app.hover(first);
  expect(app.shows(close2)).toBe(false);
  await app.hover(close1);
  await app.press(close1);
  await app.waitFor(first, { state: "gone" });
  expect(app.accessibility(second)?.selected).toBe(true);
});

test("compact terminal: accessory keys remain above the keyboard and Back returns to chat", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:chat-title-pill");
  expect(app.count("id:chat-model")).toBe(1);
  const model = app.layout("id:chat-model")!;
  const title = app.layout("id:chat-title-pill")!;
  expect(model.y + model.height / 2).toBe(title.y + title.height / 2);
  await app.press("id:chat-title-pill");
  await app.waitFor("id:workspace-launcher");
  await app.press("text:New Terminal");
  await app.waitFor("id:terminal-mobile-keys");
  expect(app.accessibility("id:detail-tab-terminal-1")?.selected).toBe(true);
  await app.press("id:workspace-new-tab");
  await app.press("id:launcher-shells");
  await app.press("text:fixture-shell");
  await app.waitFor("id:detail-tab-terminal-2");
  await app.press("id:detail-tab-terminal-1");
  expect(app.accessibility("id:detail-tab-terminal-1")?.selected).toBe(true);
  await app.press("id:detail-tab-terminal-2");
  await app.press("id:detail-close-terminal-2");
  await app.waitUntil(() => !app.shows("id:detail-tab-terminal-2"));
  await app.setKeyboardHeight(310);
  const bar = app.layout("id:terminal-mobile-keys")!;
  expect(bar.y + bar.height <= 534).toBe(true);
  expect(app.layout("id:terminal-output")!.height > 200).toBe(true);
  await app.setKeyboardHeight(0);
  await app.back();
  await app.waitFor(input);
  await app.press("id:chat-title-pill");
  await app.waitFor("id:terminal-mobile-keys");
  expect(app.accessibility("id:detail-tab-terminal-1")?.selected).toBe(true);
  await app.press("id:detail-close-terminal-1");
  await app.waitFor(input);
});

test("desktop: the composer menu keeps the draft and offers chat actions", async () => {
  const app = await open("./attachments.fixture.tsx", { ...desktop, reducedMotion: true });
  await app.waitFor(input);
  await app.type(input, "keep my draft");
  await app.press("id:app-composer-plus");
  await app.waitFor("text:选择文件");
  expect(app.shows("text:导入配置")).toBe(false);
  expect(app.shows("text:托管分享")).toBe(false);
  await app.keyboard.press("escape");
  expect(app.value(input)).toBe("keep my draft");
});

test("desktop: returning from settings keeps the computer name without another gateway request", async () => {
  const app = await open(fixture, { ...desktop, reducedMotion: true });
  await app.waitFor("text:Computer 1");
  for (let i = 0; i < 3; i++) {
    await app.press("id:app-nav-settings");
    await app.waitFor("id:settings-back-to-app");
    await app.press("id:settings-back-to-app");
    await app.waitFor(input);
    expect(app.texts().filter(t => t.startsWith("Computer "))).toEqual(["Computer 1"]);
  }
  await app.paste(input, { text: "still responsive" });
  await app.waitUntil(() => app.value(input) === "still responsive");
});
