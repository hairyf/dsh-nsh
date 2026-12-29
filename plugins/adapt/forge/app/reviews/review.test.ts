import { expect, open, test } from "nsh/test";

const item = "id:forge-item-authored-2";
const summary = "id:forge-tab-summary";
const changes = "id:forge-tab-changes";

for (const [platform, width, colorScheme] of [
  ["windows", 1122, "light"], ["windows", 899, "dark"], ["windows", 390, "dark"], ["android", 360, "light"],
] as const) {
  test("forge review " + platform + " " + width + " lists, reads, comments and opens changes", async () => {
    const app = await open("./review.fixture.tsx", { platform, width, height: 789, colorScheme, reducedMotion: true });
    await app.waitFor(item);
    expect(app.shows("text:dsh-workspace-pin#2 · hairyf")).toBe(true);
    expect(app.layout(item)!.height <= 60).toBe(true);
    await app.press("id:forge-group-authored");
    expect(app.shows(item)).toBe(false);
    await app.press("id:forge-group-authored");
    await app.press(item);
    await app.waitFor(summary);
    const detail = app.layout("id:forge-detail")!;
    expect(detail.x + detail.width <= width).toBe(true);
    const wide = platform === "windows" && width >= 900;
    expect(detail.x > 0).toBe(wide);
    if (wide) {
      const merge = app.layout("id:forge-status-merge")!;
      const checks = app.layout("id:forge-status-checks")!;
      const reviews = app.layout("id:forge-status-reviews")!;
      expect(checks.y - merge.y - merge.height).toBe(6);
      expect(reviews.y - checks.y - checks.height).toBe(6);
      expect(checks.width).toBe(merge.width);
    }
    await app.waitFor("id:forge-commits");
    await app.press("id:forge-commits");
    await app.waitFor("text:Commit 1");
    await app.press("id:forge-commits");
    await app.type("id:forge-comment", "Looks good");
    await app.press("id:forge-post");
    await app.waitFor("text:comment Looks good");
    await app.press(changes);
    await app.waitFor("text:README.md");
    await app.press("id:forge-submit-review");
    await app.waitFor("id:forge-review-confirm");
    expect(app.enabled("id:forge-review-confirm")).toBe(false);
    await app.type("id:forge-review-summary", "Review");
    expect(app.enabled("id:forge-review-confirm")).toBe(true);
    await app.press("id:forge-review-confirm");
    await app.waitFor("text:review comment Review abcdef1");
    await app.press("id:forge-tab-chat");
    await app.waitFor("id:forge-chat-composer");
    await app.press("text:评审这个变更请求");
    await app.press("id:forge-chat-composer-send");
    await app.waitFor("text:prompt 评审这个变更请求");
    await app.press("text:在主界面打开");
    await app.waitFor("text:open review");
    await app.press(summary);
    await app.press("id:forge-list-toggle");
    if (wide) await app.press("id:forge-list-toggle");
    await app.waitFor(item);
  });
}

test("forge review checks the selected head and closes with confirmation", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor("id:forge-merge");
  await app.press("id:forge-merge");
  await app.press("id:forge-merge-confirm");
  await app.waitFor("text:merge merge abcdef1");
  await app.press("id:forge-state");
  await app.press("text:关闭");
  await app.press("id:forge-close-confirm");
  await app.waitFor("text:state close");
});

test("forge review drops the selected request after a device switch or provider disable", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(item);
  await app.type("id:forge-search", "README");
  expect(app.shows("id:forge-item-authored-1")).toBe(false);
  await app.press(item);
  await app.waitFor(summary);
  await app.keyboard.press("mod+shift+d");
  await app.waitFor("id:forge-item-authored-1");
  expect(app.shows(summary)).toBe(false);
  await app.press(item);
  await app.waitFor(summary);
  await app.keyboard.press("mod+shift+g");
  expect(app.shows(summary)).toBe(false);
  expect(app.shows(item)).toBe(false);
  await app.keyboard.press("mod+shift+p");
  expect(app.shows("id:forge-review-page")).toBe(false);
});

test("forge review selects a commit and returns to all changes", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor("id:forge-commits");
  await app.press("id:forge-commits");
  await app.press("text:Commit 1");
  await app.waitFor("text:README.md");
  expect(app.shows("id:forge-submit-review")).toBe(false);
  await app.press("id:forge-commit-picker");
  await app.keyboard.down("shift");
  await app.hover("id:forge-commit-2");
  await app.press("id:forge-commit-2");
  await app.keyboard.up("shift");
  await app.waitFor("text:1…2");
  await app.press("id:forge-commit-picker");
  await app.keyboard.down("shift");
  await app.hover("id:forge-commit-abcdef1");
  await app.press("id:forge-commit-abcdef1");
  await app.keyboard.up("shift");
  await app.waitFor("text:这些提交不在同一条提交链上");
  await app.press("text:全部提交");
  await app.waitFor("id:forge-submit-review");
  await app.press("id:forge-submit-review");
  await app.keyboard.press("escape");
  expect(app.shows("id:forge-review-confirm")).toBe(false);
});

test("forge review hides passed checks until expanded and asks a reviewer", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(item);
  await app.press("id:forge-item-authored-1");
  await app.waitFor("id:forge-request-review");
  expect(app.enabled("id:forge-merge")).toBe(false);
  expect(app.shows("text:Build")).toBe(false);
  await app.press("text:显示全部 1 项");
  await app.waitFor("text:Build");
  await app.press("id:forge-request-review");
  await app.waitFor("id:forge-search-reviewer");
  await app.type("id:forge-search-reviewer", "exam");
  await app.waitFor("text:example · Reviewer");
  await app.press("text:example · Reviewer");
  await app.waitFor("text:request example");
});

test("forge review names each missing CLI and opens settings", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 390, height: 789 });
  await app.waitFor(item);
  await app.keyboard.press("mod+shift+m");
  await app.waitFor("text:未找到 gh 命令。请先安装 GitHub CLI 并登录。");
  await app.waitFor("text:未找到 glab 命令。请先安装 GitLab CLI 并登录。");
  await app.keyboard.press("mod+shift+g");
  await app.press("text:前往配置");
  await app.waitFor("text:configure");
});

test("forge review pasted unknown hosts lead to plugin settings", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 390, height: 789 });
  await app.waitFor(item);
  await app.type("id:forge-search", "https://unknown.example/a/b/pull/2");
  await app.press("id:forge-open-link");
  await app.waitFor("text:未知的代码托管平台");
  await app.press("text:添加主机…");
  await app.waitFor("text:configure");
});

test("forge review keeps drafts for the selected URL and requires reconciliation after an unknown outcome", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 1122, height: 789 });
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor("id:forge-comment");
  await app.type("id:forge-comment", "Draft");
  await app.press(changes);
  await app.waitFor("id:forge-submit-review");
  await app.press("id:forge-submit-review");
  await app.type("id:forge-review-summary", "Unknown");
  await app.press("id:forge-review-confirm");
  await app.waitFor("id:forge-review-reconcile");
  expect(app.enabled("id:forge-review-confirm")).toBe(false);
  await app.keyboard.press("escape");
  await app.press("id:forge-item-authored-1");
  await app.waitFor("id:forge-comment");
  expect(app.enabled("id:forge-post")).toBe(false);
  await app.press(item);
  await app.waitFor("id:forge-comment");
  await app.press("id:forge-post");
  await app.waitFor("text:comment Draft");
  await app.press(changes);
  await app.waitFor("id:forge-submit-review");
  await app.press("id:forge-submit-review");
  await app.press("id:forge-review-reconcile");
  expect(app.enabled("id:forge-review-confirm")).toBe(true);
});

test("forge review filters by review layer", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 390, height: 789 });
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor(changes);
  await app.press(changes);
  await app.waitFor("text:README.md");
  await app.press("id:forge-layer");
  await app.press("text:接口");
  await app.waitFor("text:没有可显示的变更");
  await app.press("id:forge-layer");
  await app.press("text:实现");
  await app.waitFor("text:README.md");
});

test("forge review chat keeps its draft and quote across workspaces and routes the native composer actions to the new session", async () => {
  const app = await open("./review.fixture.tsx", { platform: "windows", width: 390, height: 789, colorScheme: "dark" });
  await app.waitFor(item);
  await app.press(item);
  await app.waitFor("id:forge-tab-chat");
  await app.press("id:forge-tab-chat");
  await app.waitFor("id:forge-chat-composer");
  await app.press("text:检出并运行相关测试");
  await app.waitFor("text:worktree review");
  await app.press("text:解释失败的检查");
  await app.press("id:forge-workspace");
  await app.press("text:Other");
  await app.waitFor("id:forge-chat-composer");
  await app.press("id:forge-chat-composer-plus");
  await app.waitFor("text:提及文件");
  await app.press("text:规划模式");
  await app.waitFor("text:plan other true");
  await app.press("id:forge-chat-composer-send");
  await app.waitFor("text:prompt 解释失败的检查");
  await app.press("text:在主界面打开");
  await app.waitFor("text:open other");
});
