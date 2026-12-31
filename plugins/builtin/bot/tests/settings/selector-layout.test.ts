import { expect, open, test, type LayoutTreeNode } from "nsh/test";

const fixture = "../fixtures/visual.fixture.tsx";
const desktop = { width: 1456, height: 1080, platform: "windows", reducedMotion: true } as const;
const createFields = ["bot-folder", "bot-model", "bot-thinking", "bot-create-preset"];
const search = "label:输入关键词筛选";
type App = Awaited<ReturnType<typeof open>>;

function find(
  nodes: LayoutTreeNode[],
  match: (node: LayoutTreeNode) => boolean,
): LayoutTreeNode | undefined {
  for (const node of nodes) {
    if (node.hidden) continue;
    if (match(node)) return node;
    const child = find(node.children, match);
    if (child) return child;
  }
}

function aligned(actual: number, expected: number) {
  if (Math.abs(actual - expected) > 2) throw Error(`Expected ${expected} ± 2pt, got ${actual}`);
}

function checkFields(app: App, ids: string[]) {
  const tree = app.layoutTree();
  const fields = ids.map((id) => {
    const button = find(tree, (node) => node.testID === id);
    if (!button) throw Error(`Missing selector ${id}`);
    // The right-hand glyph has no accessible name. Measure its rendered bounds,
    // not the button's: equal widths alone still allow an arrow next to the label.
    const label = find(button.children, (node) => node.type === "text")?.frame;
    if (!label || label.width <= 0) throw Error(`Missing selector label in ${id}`);
    const glyph = (node: LayoutTreeNode) => node.type === "canvas" || node.type === "image";
    const icon = find(
      button.children,
      (node) => glyph(node) && node.frame.x >= label.x + label.width,
    )?.frame;
    if (!icon || icon.width <= 0) throw Error(`Missing or overlapping arrow in ${id}`);
    if (id === "bot-permission") {
      const shield = find(
        button.children,
        (node) => glyph(node) && node.frame.x + node.frame.width <= label.x,
      );
      if (!shield || shield.frame.width <= 0) throw Error("Missing permission shield");
    }
    const { x, width, height } = button.frame;
    const arrow = icon.x + icon.width / 2;
    expect(width > 0 && height > 0 && width <= 251).toBe(true);
    expect(arrow > x + width - 26 && icon.x + icon.width <= x + width).toBe(true);
    return { x, width, height, arrow };
  });
  for (const field of fields.slice(1)) {
    aligned(field.x, fields[0].x);
    aligned(field.width, fields[0].width);
    aligned(field.height, fields[0].height);
    aligned(field.arrow, fields[0].arrow);
  }
  return fields[0];
}

async function create(app: App) {
  await app.waitFor("id:bot-compose");
  await app.press("id:bot-compose");
  await app.waitFor("id:bot-recipient");
  await app.press("text:新建 Bot");
  await app.waitFor("id:bot-create-page");
  await app.scroll("id:app-bot-create-page", 1000);
  await app.waitFor("id:bot-create-preset");
}

test("创建 Bot：工作文件夹、模型、思考、Agent 预设同宽，短标签和选择后箭头仍靠右对齐", async () => {
  const app = await open(fixture, desktop);
  await create(app);
  const model = checkFields(app, createFields);
  expect(model.width < app.layout("id:bot-instructions")!.width).toBe(true);
  for (const id of createFields) {
    const search = id === "bot-folder" ? "label:搜索文件夹或路径" : "label:输入关键词筛选";
    await app.press(`id:${id}`);
    await app.waitFor(search);
    expect(app.shows("id:model-group-provider")).toBe(id === "bot-model");
    if (id === "bot-thinking") {
      await app.press("text:低");
      await app.waitFor("id:bot-thinking >> text:低");
    } else {
      await app.keyboard.press("escape");
    }
    await app.waitFor(search, { state: "gone" });
    aligned(checkFields(app, createFields).arrow, model.arrow);
  }
});

test("创建 Bot：窄屏大字时四项一起收缩，不挤出表单或遮住箭头", async () => {
  const app = await open(fixture, {
    width: 292,
    height: 900,
    platform: "android",
    colorScheme: "dark",
    fontScale: 1.7,
    reducedMotion: true,
  });
  await create(app);
  const model = checkFields(app, createFields);
  const form = app.layout("id:bot-instructions")!;
  expect(
    model.width < 250 && model.x >= form.x - 1 && model.x + model.width <= form.x + form.width + 1,
  ).toBe(true);
});

test("Bot 详情选择器对齐，团队默认模型和工作区使用设置页紧凑触发器", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.waitFor("id:bot-edit-settings");
  await app.press("id:bot-edit-settings");
  await app.waitFor("id:bot-agent-preset");
  const fields = [
    "bot-model",
    "bot-thinking",
    "bot-permission",
    "bot-folder",
    "bot-agent-preset",
    "bot-code-mode",
  ];
  const detail = checkFields(app, fields);
  for (const [id, value] of [
    ["bot-permission", "仅可查看"],
    ["bot-agent-preset", ""],
    ["bot-code-mode", "分层并发"],
    ["bot-code-mode", "仅代码"],
  ]) {
    await app.press(`id:${id}`);
    await app.waitFor(search);
    expect(app.shows("id:model-group-provider")).toBe(false);
    if (value) {
      await app.press(`text:${value}`);
      await app.waitFor(`id:${id} >> text:${value}`);
    } else {
      await app.keyboard.press("escape");
    }
    await app.waitFor(search, { state: "gone" });
    aligned(checkFields(app, fields).arrow, detail.arrow);
  }
  await app.press("id:bot-close-details");
  await app.press("id:desktop-title-search");
  await app.type("id:bot-search", "设置");
  await app.press("id:bot-search >> text:设置");
  await app.press("id:settings-nav-ds-bot-models");
  await app.waitFor("id:app-ds-bot-models-page");
  await app.waitFor("id:bot-model");
  const team = checkFields(app, ["bot-model"]);
  await app.press("id:bot-model");
  await app.press("id:model-group-provider");
  await app.press("text:DeepSeek");
  await app.press("text:deepseek/deepseek-v4-flash");
  await app.waitFor("id:bot-model >> text:DeepSeek V4 Flash");
  await app.press("id:settings-nav-ds-bot-workspace");
  await app.waitFor("id:bot-workspace >> text:team");
  const folder = checkFields(app, ["bot-workspace"]);
  aligned(team.height, folder.height);
  aligned(team.arrow, folder.arrow);
  expect(folder.width < team.width).toBe(true);
  await app.press("id:settings-nav-ds-bot-models");
  await app.waitFor("id:bot-model >> text:DeepSeek V4 Flash");
});

test("工作模式切换先确认，执行模型可单独选择并恢复继承", async () => {
  const app = await open(fixture, {
    ...desktop,
    colorScheme: "dark",
    host: { params: { codeMode: false } },
  });
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.waitFor("text:路由模式");
  expect(app.shows("id:bot-code-mode")).toBe(false);
  await app.press("text:路由模式");
  await app.press("id:bot-work-mode-cancel");
  expect(app.shows("id:bot-worker-model")).toBe(false);
  await app.press("text:路由模式");
  await app.press("id:bot-work-mode-confirm");
  await app.waitFor("id:bot-worker-model >> text:跟随 Bot 的模型");
  await app.press("id:bot-worker-model");
  await app.press("id:model-group-provider");
  await app.press("text:DeepSeek");
  await app.press("text:deepseek/deepseek-v4-flash");
  await app.waitFor("id:bot-worker-model >> text:DeepSeek V4 Flash");
  await app.waitFor("id:bot-model >> text:DeepSeek V4 Pro");
  await app.press("id:bot-worker-model");
  await app.press("text:跟随 Bot 的模型");
  await app.waitFor("id:bot-worker-model >> text:跟随 Bot 的模型");
  await app.press("text:直接执行");
  await app.press("id:bot-work-mode-confirm");
  await app.waitFor("id:bot-work-mode-confirm", { state: "gone" });
  expect(app.shows("id:bot-worker-model")).toBe(false);
});

test("群设置：回答者、群共享权限和工作文件夹共用同款触发器，直接打开命令选择器", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-row-room:tauri");
  await app.press("id:bot-row-room:tauri");
  await app.waitFor("text:帮我核对一下这次更新的进度。");
  await app.type("id:bot-input", "保留群草稿");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.waitFor("id:bot-mode");
  const ids = ["bot-mode", "bot-permission", "bot-folder"];
  const mode = checkFields(app, ids);
  aligned(mode.width, 250);
  aligned(mode.height, 34);
  await app.press("id:bot-mode");
  await app.waitFor(search);
  await app.waitFor("text:管理员回答未点名的消息。");
  expect(app.shows("id:model-group-provider")).toBe(false);
  await app.press("text:所有人");
  await app.waitFor("id:bot-mode >> text:所有人");
  await app.press("id:bot-folder");
  await app.waitFor("label:搜索文件夹或路径");
  expect(app.shows("id:model-group-provider")).toBe(false);
  expect(app.shows("text:输入路径…")).toBe(false);
  await app.press("id:bot-folder-browse");
  await app.press("id:bot-folder-picker-entry-0");
  await app.press("id:bot-folder-picker-choose");
  await app.waitFor("id:bot-folder >> text:Project");
  aligned(checkFields(app, ids).arrow, mode.arrow);
  await app.press("id:bot-admin-chief");
  await app.press("id:bot-mode");
  await app.waitFor("text:先选一个管理员");
  await expect(app.press("role:option[管理员主持]")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });
  await app.keyboard.press("escape");
  await app.waitFor(search, { state: "gone" });
  await app.waitFor("id:bot-mode >> text:所有人");
  await app.waitFor("id:bot-folder >> text:Project");
  await app.press("id:bot-close-details");
  expect(app.value("id:bot-input")).toBe("保留群草稿");
});

test("群设置：回答者保存失败保留旧选择，在对话框内重试更新", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
    colorScheme: "dark",
  });
  await app.waitFor("text:Group");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.press("id:bot-mode");
  await app.press("role:option[Admin leads]");
  await app.waitFor("text:Mode change failed");
  await app.waitFor("id:bot-mode >> text:Everyone");
  await app.press("id:bot-mode-retry");
  await app.waitFor("id:bot-mode-backdrop", { state: "gone" });
  await app.waitFor("id:bot-mode >> text:Admin leads");
});

for (const viewport of [desktop, { ...desktop, width: 720, colorScheme: "dark" as const }]) {
  test(`单 Bot 详情 ${viewport.width}：工作文件夹与权限对齐，直接弹窗并保留完整路径`, async () => {
    const app = await open(fixture, viewport);
    await app.waitFor("id:bot-details");
    await app.press("id:bot-details");
    await app.waitFor("id:bot-folder");
    const fields = ["bot-permission", "bot-folder"];
    const frame = checkFields(app, fields);
    aligned(frame.width, 250);
    aligned(frame.height, 34);
    expect(app.layout("id:bot-folder")!.clipped).toBe(false);
    expect(app.texts()).not.toContain("/work/team");
    await app.press("id:bot-folder");
    await app.waitFor("id:bot-folder-backdrop");
    expect(app.texts()).toContain("/work/team");
    expect(app.shows("text:输入路径…")).toBe(false);
    await app.press("id:bot-folder-browse");
    await app.waitFor("id:bot-folder-picker-entry-0");
    await app.keyboard.press("escape");
    await app.waitFor("id:bot-folder-backdrop");
    await app.press("id:bot-folder-cancel");
    await app.waitFor("id:bot-folder >> text:team");
    await app.press("id:bot-folder");
    await app.press("text:浏览文件夹…");
    await app.press("text:Project");
    await app.press("id:bot-folder-picker-choose");
    await app.waitFor("id:bot-folder >> text:Project");
    aligned(checkFields(app, fields).arrow, frame.arrow);
    await app.press("id:bot-close-details");
    await app.press("id:bot-details");
    await app.waitFor("id:bot-folder >> text:Project");
    await app.press("id:bot-folder");
    expect(app.texts()).toContain("/work/team/Project");
    await app.keyboard.press("escape");
    await app.waitFor("id:bot-folder-backdrop", { state: "gone" });
  });
}

test("定时任务：模式、重复、间隔共用选择器，切换脚本模式应用默认间隔", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", desktop);
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  await app.press("text:No scheduled tasks yet. Add one");
  await app.press("id:bot-schedule-new");
  await app.press("id:bot-schedule-mode");
  await app.waitFor("id:bot-schedule-mode-backdrop");
  await app.press("role:option[Check script]");
  await app.waitFor("id:bot-schedule-unit >> text:minutes");
  checkFields(app, ["bot-schedule-mode", "bot-schedule-frequency", "bot-schedule-unit"]);
  await app.press("id:bot-schedule-mode");
  await app.press("role:option[Prompt]");
  await app.waitFor("id:bot-schedule-unit", { state: "gone" });
});

test("定时任务：重复、间隔共享弹窗和触发器", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-details");
  await app.press("id:bot-details");
  await app.press("text:还没有定时任务，去添加");
  await app.press("id:bot-schedule-new");
  await app.press("id:bot-schedule-frequency");
  await app.waitFor("id:bot-schedule-frequency-backdrop");
  await app.press("role:option[重复]");
  await app.waitFor("id:bot-schedule-unit");
  checkFields(app, ["bot-schedule-frequency", "bot-schedule-unit"]);
  await app.press("id:bot-schedule-unit");
  await app.waitFor("id:bot-schedule-unit-backdrop");
  await app.press("role:option[分钟]");
  await app.waitFor("id:bot-schedule-unit >> text:分钟");
});
