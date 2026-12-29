import { expect, open, test } from "nsh/test";

const fixture = "./create-agents.fixture.tsx";
const desktop = { width: 1100, height: 1180, platform: "windows", reducedMotion: true } as const;
const submit = "id:bot-create-submit";
const refresh = "id:bot-cli-refresh";
const login = "id:bot-cli-login-local-codex-cli";
const use = "id:bot-cli-use-local-codex-cli";
const search = "label:输入关键词筛选";
type App = Awaited<ReturnType<typeof open>>;

async function showAgents(app: App) {
  await app.waitFor("id:bot-create-preset");
  await app.scroll("id:app-bot-create-page", 1000);
  await app.press("text:本地 Agent");
  await app.waitFor(login);
  await app.scroll("id:app-bot-create-page", 1000);
}

function unbound(app: App) {
  expect(app.accessibility(submit)?.disabled).toBe(true);
  expect(app.shows("id:bot-model")).toBe(false);
  expect(app.shows("id:bot-create-cli")).toBe(false);
  expect(app.shows(search)).toBe(false);
}

test("创建：切换到本地立即平铺 CLI、配置和自定义命令，复制登录命令不绑定", async () => {
  const app = await open(fixture, desktop);
  await showAgents(app);
  unbound(app);
  const lines = ["未登录 · 0.166.0", "已登录 · 2.1.0", "登录状态未知", "work --acp"];
  let y = 0;
  for (const line of lines) {
    const rect = app.layout("text:" + line)!;
    expect(rect.y > y).toBe(true);
    y = rect.y;
  }
  expect(app.shows("text:Codex 工作配置")).toBe(true);
  expect(app.shows("text:不支持的配置")).toBe(false);
  expect(app.shows("id:bot-cli-login-local-claude-code")).toBe(false);
  expect(app.shows("id:bot-cli-login-local-codex-cli@dev")).toBe(false);
  await app.press(login);
  await app.waitFor("text:已复制");
  expect(app.clipboard()).toBe("codex login");
  unbound(app);
});

test("创建：仅按使用后显示真实模型和思考，API 草稿独立，提交绑定的本地路由", async () => {
  const app = await open(fixture, desktop);
  await showAgents(app);
  await app.press(use);
  await app.waitFor("id:bot-model >> text:CLI 默认");
  expect(app.shows("id:bot-thinking")).toBe(true);
  expect(app.shows("id:bot-create-preset")).toBe(false);
  await app.press("text:模型 API");
  await app.waitFor("id:bot-model >> text:Chat");
  expect(app.shows("id:bot-cli-list")).toBe(false);
  await app.press("id:bot-model");
  await app.waitFor(search);
  await app.keyboard.press("escape");
  await app.waitFor(search, { state: "gone" });
  // The API form is still scrolled to the engine section after dismissing the picker.
  await app.press("text:本地 Agent");
  await app.waitFor("id:bot-model >> text:CLI 默认");
  await app.waitFor(use);
  expect(app.accessibility(use)?.disabled).toBe(true);
  await app.press("id:bot-cli-use-local-claude-code");
  await app.press(submit);
  await app.waitFor("text:bot:local-claude-code/default");
});

test("创建：刷新失败可原地重试，空列表可重新发现，不自动绑定", async () => {
  const app = await open(fixture, desktop);
  await showAgents(app);
  await app.press(refresh);
  await app.waitFor("text:刷新失败");
  expect(app.shows(login)).toBe(true);
  await app.press("text:重试");
  await app.waitFor("text:未找到 Agent CLI");
  expect(app.shows(login)).toBe(false);
  await app.press(refresh);
  await app.waitFor(login);
  unbound(app);
});

test("创建：暗色窄屏的登录、使用按钮均完整位于各自行内", async () => {
  const app = await open(fixture, {
    width: 320,
    height: 980,
    platform: "android",
    colorScheme: "dark",
    fontScale: 1.5,
    reducedMotion: true,
  });
  await showAgents(app);
  const row = app.layout("id:bot-cli-row-local-codex-cli")!;
  expect(row.x >= 0 && row.x + row.width <= 320).toBe(true);
  for (const id of [login, use]) {
    const box = app.layout(id)!;
    expect(box.x >= row.x && box.x + box.width <= row.x + row.width).toBe(true);
    expect(box.y >= row.y && box.y + box.height <= row.y + row.height).toBe(true);
  }
  await app.press(login);
  await app.waitFor("text:已复制");
  unbound(app);
});
