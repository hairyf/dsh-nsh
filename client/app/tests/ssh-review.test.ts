import { expect, open, test } from "nsh/test";

test("Review routes by session, splits mixed patches and never falls back to local Git on disconnect", async () => {
  const app = await open("./ssh-review.fixture.tsx", {
    platform: "windows",
    width: 860,
    height: 760,
    reducedMotion: true,
  });
  const log = () => app.texts("id:log").join("");
  await app.waitFor("id:review-commit");
  await app.waitUntil(() => log() === "local:/local");
  await app.press("id:remote");
  await app.waitFor("text:已暂存");
  await app.waitFor("text:未暂存");
  await app.waitFor("text:+2");
  expect(log()).toBe("local:/local,initial:git,initial:diff:mixed.txt");
  expect(app.shows("id:review-commit")).toBe(true);
  expect(app.shows("id:review-unstage-mixed.txt")).toBe(true);
  expect(app.shows("id:review-stage-mixed.txt")).toBe(true);
  expect(app.shows("id:review-discard-untracked.txt")).toBe(false);
  const discard = app.layout("id:review-discard-mixed.txt")!;
  const stage = app.layout("id:review-stage-mixed.txt")!;
  expect(discard.width >= 28 && stage.width >= 28).toBe(true);
  expect(stage.x - (discard.x + discard.width)).toBeGreaterThanOrEqual(4);
  for (const width of [860, 340]) {
    await app.setViewport(width, 680);
    for (const selector of [
      "label:未提交",
      "label:视图选项",
      "label:查找",
      "label:文件列表",
      "id:review-commit",
      "id:review-push",
      "id:review-file-mixed.txt",
    ]) {
      const box = app.layout(selector)!;
      expect(box.x >= 0 && box.width > 0 && box.x + box.width <= width + 1).toBe(true);
    }
    const commit = app.layout("id:review-commit")!;
    const push = app.layout("id:review-push")!;
    expect(push.x - (commit.x + commit.width)).toBeGreaterThanOrEqual(5);
  }
  await app.press("label:查找");
  await app.type("id:review-find", "added");
  await app.waitFor("text:1 / 1");
  expect(log().endsWith("initial:diff:untracked.txt")).toBe(true);
  await app.press("id:close");
  await app.waitFor("text:请重新连接工作区后再查看改动。");
  expect(app.shows("id:review-file-mixed.txt")).toBe(false);
  expect(app.shows("id:review-commit")).toBe(false);
  await app.press("id:connect");
  await app.waitFor("text:未暂存");
  expect(log().endsWith("new:git,new:diff:mixed.txt")).toBe(true);
  expect(log().split("local:").length).toBe(2);
  await app.press("id:local");
  await app.waitFor("id:review-commit");
  await app.waitUntil(() => log().endsWith("local:/local"));
});

test("SSH Review confirms restore and push and commits only staged changes", async () => {
  const app = await open("./ssh-review.fixture.tsx", {
    platform: "windows",
    width: 880,
    height: 680,
    reducedMotion: true,
  });
  const log = () => app.texts("id:log").join("");
  await app.press("id:remote");
  await app.waitFor("id:review-discard-mixed.txt");
  await app.press("id:review-discard-mixed.txt");
  await app.waitFor("id:review-confirm-dialog");
  await app.press("id:review-cancel");
  await app.waitUntil(() => !app.shows("id:review-confirm-dialog"));
  expect(log().includes("gitDiscard")).toBe(false);
  await app.press("id:review-discard-mixed.txt");
  await app.waitFor("id:review-confirm");
  await app.press("id:review-confirm");
  await app.waitUntil(() => !app.shows("id:review-stage-mixed.txt"));
  expect(log().includes("initial:gitDiscard:mixed.txt")).toBe(true);
  await app.press("id:review-unstage-mixed.txt");
  await app.waitFor("id:review-stage-mixed.txt");
  await app.setViewport(340, 660);
  await app.waitFor("id:review-actions-mixed.txt");
  await app.press("id:review-actions-mixed.txt");
  await app.waitFor("label:暂存");
  await app.press("label:暂存");
  await app.waitUntil(() => log().split("gitStage:mixed.txt").length === 3);
  await app.press("id:review-commit");
  await app.waitFor("id:review-commit-dialog");
  expect(app.shows("text:包含未暂存的改动和未跟踪文件")).toBe(false);
  await app.setViewport(340, 310);
  expect(app.layout("id:review-submit-commit")?.clipped).toBe(false);
  await app.setViewport(340, 660);
  await app.type("id:review-commit-message", "Save staged changes");
  await app.press("id:review-submit-commit");
  await app.waitFor("text:已提交 fedcba9876");
  expect(app.shows("id:review-file-untracked.txt")).toBe(true);
  expect(log().includes("gitPush")).toBe(false);
  await app.press("id:review-push");
  await app.waitFor("text:main (fedcba9876) → origin/main");
  expect(log().includes("gitPush")).toBe(false);
  await app.press("id:review-confirm");
  await app.waitFor("text:已推送至 origin/main");
  expect(log().split("gitPush").length).toBe(2);
});
