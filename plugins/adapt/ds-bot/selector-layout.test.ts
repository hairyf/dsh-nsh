import { expect, open, test, type LayoutTreeNode } from "nsh/test";

const fixture = "./visual.fixture.tsx";
const desktop = { width: 1456, height: 1080, platform: "windows", reducedMotion: true } as const;
const createFields = ["bot-model", "bot-thinking", "bot-create-preset"];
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

test("创建 Bot：模型、思考、Agent 预设同宽，短标签和选择后箭头仍靠右对齐", async () => {
  const app = await open(fixture, desktop);
  await create(app);
  const model = checkFields(app, createFields);
  expect(model.width < app.layout("id:bot-instructions")!.width).toBe(true);
  for (const id of createFields) {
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

test("创建 Bot：窄屏大字时三项一起收缩，不挤出表单或遮住箭头", async () => {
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

test("Bot 详情设置和团队默认模型：同类选择器共用紧凑尺寸和右端箭头", async () => {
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
    "bot-agent-preset",
    "bot-code-mode",
  ];
  const detail = checkFields(app, fields);
  for (const [id, value] of [
    ["bot-permission", "仅可查看"],
    ["bot-agent-preset", ""],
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
  aligned(team.height, detail.height);
  aligned(team.width, detail.width);
});

test("群设置：回答者与共享权限同宽，切换回答者后箭头保持靠右", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-row-room:tauri");
  await app.press("id:bot-row-room:tauri");
  await app.waitFor("text:帮我核对一下这次更新的进度。");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.waitFor("id:bot-mode");
  const mode = checkFields(app, ["bot-mode"]);
  const permission = checkFields(app, ["bot-permission"]);
  aligned(mode.x, permission.x);
  aligned(mode.width, permission.width);
  await app.press("id:bot-mode");
  await app.press("text:所有人");
  await app.waitFor("id:bot-mode >> text:所有人");
  aligned(checkFields(app, ["bot-mode"]).arrow, mode.arrow);
});
