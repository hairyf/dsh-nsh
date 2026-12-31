import { expect, open, test } from "nsh/test";

const fixture = "../fixtures/visual.fixture.tsx";
const desktop = { width: 1456, height: 1080, platform: "windows", reducedMotion: true } as const;
type App = Awaited<ReturnType<typeof open>>;
const shapeIds =
  "whale star moon cloud spark bear puppy kitty bunny octopus sprout bloom acorn squircle gumdrop peanut saucer beacon pebbles plus".split(
    " ",
  );
const colorIds = "black brown red orange yellow green cyan blue violet magenta gray aurora".split(
  " ",
);
const page = "id:bot-create-page",
  scroll = "id:app-bot-create-page",
  submit = "id:bot-create-submit";
function frame(app: App, selector: string) {
  const rect = app.layout(selector);
  if (!rect || rect.width <= 0 || rect.height <= 0)
    throw Error(`Missing or collapsed: ${selector} ${JSON.stringify(rect)}`);
  return { ...rect, cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2 };
}
function aligned(actual: number, expected: number) {
  if (Math.abs(actual - expected) > 2)
    throw Error(`Expected alignment within 2pt: ${actual} vs ${expected}`);
}
async function createFromRecipients(app: App) {
  await app.waitFor("id:bot-compose");
  await app.press("id:bot-compose");
  await app.waitFor("id:bot-recipient");
  await app.press("text:新建 Bot");
  await app.waitFor(page);
  await app.waitFor(submit);
}
function assertGrid(app: App, ids: string[], kind: "shape" | "color", columns: number) {
  const cells = ids.map((id) => {
    const selector = `id:bot-create-${kind}-${id}`;
    expect(app.count(selector)).toBe(1);
    return frame(app, selector);
  });
  const surface = frame(app, page);
  for (let index = 0; index < cells.length; index++) {
    const cell = cells[index],
      col = index % columns;
    aligned(cell.cx, cells[col].cx);
    aligned(cell.cy, cells[index - col].cy);
    if (col) expect(cell.x >= cells[index - 1].x + cells[index - 1].width - 1).toBe(true);
    if (index >= columns)
      expect(cell.y >= cells[index - columns].y + cells[index - columns].height - 1).toBe(true);
    expect(cell.x >= surface.x && cell.x + cell.width <= surface.x + surface.width).toBe(true);
  }
  aligned((cells[0].cx + cells[columns - 1].cx) / 2, surface.cx);
}
function assertPlacement(app: App, width: number, height: number) {
  const surface = frame(app, page),
    main = frame(app, "id:app-main-surface");
  expect(app.count("id:bot-create-dialog")).toBe(0);
  expect(app.count("id:app-main-surface >> id:bot-create-page")).toBe(1);
  expect(app.shows("id:bot-recipient")).toBe(false);
  expect(app.shows("id:bot-input")).toBe(false);
  aligned(surface.x, main.x);
  aligned(surface.y, main.y);
  aligned(surface.width, main.width);
  aligned(surface.height, main.height);
  aligned(surface.x + surface.width, width);
  aligned(surface.y + surface.height, height);
  if (width === desktop.width) {
    const sidebar = frame(app, "id:bot-sidebar-pane");
    expect(sidebar.width > 0 && sidebar.x + sidebar.width <= surface.x).toBe(true);
  } else {
    aligned(surface.x, 0);
    aligned(surface.y, 0);
  }
  expect(app.shows(`${scroll} >> text:创建 Bot`)).toBe(true);
  aligned(frame(app, "id:bot-create-preview-name").cx, surface.cx);
  const cancel = frame(app, "id:bot-create-cancel"),
    create = frame(app, submit);
  aligned(cancel.cy, create.cy);
  expect(
    cancel.x + cancel.width <= create.x && create.y + create.height <= surface.y + surface.height,
  ).toBe(true);
}
function assertFields(app: App) {
  const name = frame(app, "id:bot-name"),
    role = frame(app, "id:bot-role"),
    instructions = frame(app, "id:bot-instructions");
  aligned(name.cy, role.cy);
  aligned(name.width, role.width);
  expect(role.x >= name.x + name.width && instructions.y >= name.y + name.height).toBe(true);
  aligned(instructions.x, name.x);
  aligned(instructions.x + instructions.width, role.x + role.width);
}

test("创建 Bot：主区页面、五列四行造型、六列两行颜色、表单并排与固定底栏", async () => {
  const app = await open(fixture, desktop);
  await createFromRecipients(app);
  assertPlacement(app, desktop.width, desktop.height);
  assertGrid(app, shapeIds, "shape", 5);
  assertGrid(app, colorIds, "color", 6);
  const left = frame(app, "id:bot-create-shuffle"),
    center = frame(app, "id:bot-create-upload"),
    right = frame(app, "id:bot-create-library");
  aligned(left.cy, center.cy);
  aligned(right.cy, center.cy);
  aligned((left.x + right.x + right.width) / 2, frame(app, page).cx);
  await app.press("id:bot-create-shape-star");
  await app.press("id:bot-create-color-blue");
  const action = frame(app, submit),
    before = frame(app, "id:bot-name");
  await app.scroll(scroll, 1000);
  expect(frame(app, "id:bot-name").y < before.y).toBe(true);
  aligned(frame(app, submit).cy, action.cy);
  assertFields(app);
});

test("创建 Bot：模型弹层 Esc 只退一层，返回收件人后重新创建，关闭保留会话草稿", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-input");
  await app.type("id:bot-input", "保留原会话草稿");
  await createFromRecipients(app);
  await app.scroll(scroll, 1000);
  await app.type("id:bot-name", "临时 Bot");
  await app.press("id:bot-model");
  await app.waitFor("id:model-group-provider");
  await app.keyboard.press("Escape");
  expect(app.shows("id:model-group-provider")).toBe(false);
  expect(app.value("id:bot-name")).toBe("临时 Bot");
  await app.scroll(scroll, -1000);
  await app.press("id:bot-create-back");
  await app.waitFor("text:新建 Bot");
  expect(app.shows(page)).toBe(false);
  await app.press("text:新建 Bot");
  await app.waitFor(page);
  expect(app.value("id:bot-name")).toBe("");
  await app.press("id:bot-create-close");
  await app.waitFor("id:bot-input");
  expect(app.value("id:bot-input")).toBe("保留原会话草稿");
});

test("创建 Bot：窄窗不溢出，滚动后提交进入新 Bot 详情", async () => {
  const viewport = { width: 390, height: 844, platform: "android", reducedMotion: true } as const;
  const app = await open(fixture, viewport);
  await createFromRecipients(app);
  assertPlacement(app, viewport.width, viewport.height);
  assertGrid(app, shapeIds, "shape", 5);
  assertGrid(app, colorIds, "color", 6);
  const footer = frame(app, submit);
  await app.scroll(scroll, 1000);
  assertFields(app);
  aligned(frame(app, submit).cy, footer.cy);
  await app.type("id:bot-name", "窄窗新成员");
  await app.type("id:bot-role", "审批协调");
  await app.press("text:路由模式");
  await app.waitFor("id:bot-worker-model");
  expect(app.shows("id:bot-work-mode-confirm")).toBe(false);
  await app.press("id:bot-worker-model");
  await app.press("id:model-group-provider");
  await app.press("text:DeepSeek");
  await app.press("text:deepseek/deepseek-v4-flash");
  await app.waitFor("id:bot-worker-model >> text:DeepSeek V4 Flash");
  await app.press(submit);
  await app.waitFor("id:bot-close-details");
  expect(app.shows(page)).toBe(false);
  // Creation opens settings. Its label field is distinct from the profile's inline editor.
  await app.waitFor("id:bot-edit-name");
  expect(app.value("id:bot-edit-name")).toBe("窄窗新成员");
  await app.waitFor("id:bot-worker-model >> text:DeepSeek V4 Flash");
  expect(app.value("id:bot-role")).toBe("审批协调");
  await app.press("id:bot-detail-back");
  await app.waitFor("id:bot-label");
  expect(app.value("id:bot-label")).toBe("审批协调");
  await app.press("id:bot-close-details");
  await app.waitFor("id:bot-input");
  expect(app.shows("text:窄窗新成员")).toBe(true);
});

test("创建 Bot：小屏软键盘弹出时输入框和固定底栏不被遮挡，收起后保留草稿", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    reducedMotion: true,
  });
  await createFromRecipients(app);
  const initial = frame(app, submit);
  await app.scroll(scroll, 1000);
  await app.type("id:bot-name", "键盘测试");
  await app.setKeyboardHeight(310);
  await app.type("id:bot-role", "审批");
  const role = frame(app, "id:bot-role"),
    body = frame(app, scroll),
    footer = frame(app, submit);
  if (
    role.y < body.y - 1 ||
    role.y + role.height > body.y + body.height + 1 ||
    body.y + body.height > footer.y ||
    footer.y + footer.height > 534
  )
    throw Error(`Keyboard overlap: ${JSON.stringify({ role, body, footer })}`);
  await app.setKeyboardHeight(0);
  aligned(frame(app, submit).cy, initial.cy);
  expect(app.value("id:bot-name")).toBe("键盘测试");
  expect(app.value("id:bot-role")).toBe("审批");
  await app.press("id:bot-create-cancel");
  await app.waitFor("id:bot-recipient");
});

test("创建 Bot：上传照片和图库批量导入使用系统图片选择器，取消不触发路径弹窗", async () => {
  const app = await open(fixture, desktop);
  await createFromRecipients(app);
  app.onPick(() => null);
  await app.press("id:bot-create-upload");
  await app.press("id:bot-create-library");
  await app.waitFor("text:导入照片");
  await app.press("text:导入照片");
  const picks = app.picks();
  expect(picks.length).toBe(2);
  expect(picks[0].multiple).toBe(false);
  expect(picks[0].limit).toBe(1);
  expect(picks[1].multiple).toBe(true);
  for (const request of picks) {
    expect(request.kind).toBe("images");
    expect(request.maxDimension).toBe(160);
  }
  expect(app.shows("id:file-picker-dialog")).toBe(false);
  await app.waitFor("text:头像库中还没有照片。");
});
