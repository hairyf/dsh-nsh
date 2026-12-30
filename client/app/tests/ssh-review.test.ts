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
  expect(app.shows("id:review-commit")).toBe(false);
  expect(app.shows("label:暂存")).toBe(false);
  for (const width of [860, 340]) {
    await app.setViewport(width, 680);
    for (const selector of [
      "label:未提交",
      "label:视图选项",
      "label:查找",
      "label:文件列表",
      "id:review-file-mixed.txt",
    ]) {
      const box = app.layout(selector)!;
      expect(box.x >= 0 && box.width > 0 && box.x + box.width <= width + 1).toBe(true);
    }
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
