import { expect, open, test } from "nsh/test";

test("Review distinguishes an ordinary folder from a Git error locally and over SSH", async () => {
  const fixture = "./ssh-review.fixture.tsx";
  const options = { platform: "windows", width: 460, height: 530, reducedMotion: true } as const;
  const app = await open(fixture, { ...options, host: { params: { nonRepo: true } } });
  const empty = "text:当前工作区不在 Git 仓库中";
  const checkEmpty = async () => {
    await app.waitFor(empty);
    for (const selector of [
      "id:review-commit",
      "label:未提交",
      "label:查找",
      "text:重试",
      "text:无法读取改动",
    ])
      expect(app.shows(selector)).toBe(false);
  };
  await checkEmpty();
  await app.press("id:toggle-review");
  await app.press("id:toggle-review");
  await app.waitFor("text:没有改动");
  await app.press("id:remote");
  await checkEmpty();
  await app.press("id:local");
  await app.waitFor("id:review-commit");
  const error = await open(fixture, { ...options, host: { params: { failure: true } } });
  await error.waitFor("text:重试");
  expect(error.shows(empty)).toBe(false);
  await error.press("text:重试");
  await error.waitUntil(() => error.texts("id:log").join("") === "local:/local,local:/local");
});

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

test("Remote review filters files and searches only the selected Git patch without write controls", async () => {
  const app = await open("./ssh-review.fixture.tsx", {
    platform: "windows",
    colorScheme: "dark",
    width: 860,
    height: 760,
    reducedMotion: true,
  });
  await app.press("id:remote");
  await app.waitFor("text:已暂存的改动  2");
  await app.waitFor("text:未暂存的改动  2");
  await app.press("label:未提交");
  await app.press("label:已暂存");
  await app.waitFor("id:review-file-gone.txt");
  expect(app.shows("id:review-file-untracked.txt")).toBe(false);
  expect(app.shows("label:取消暂存")).toBe(false);
  expect(app.shows("id:review-commit")).toBe(false);
  await app.press("label:查找");
  await app.type("id:review-find", "working");
  await app.waitFor("text:无结果");
  await app.setViewport(340, 720);
  await app.press("label:已暂存");
  await app.press("label:未暂存");
  await app.waitFor("text:1 / 1");
  await app.waitFor("id:review-file-untracked.txt");
  expect(app.shows("id:review-file-gone.txt")).toBe(false);
  expect(app.shows("label:暂存")).toBe(false);
  expect(app.shows("id:review-commit")).toBe(false);
  await app.press("label:未暂存");
  await app.press("label:未提交");
  await app.waitFor("text:已暂存");
  await app.waitFor("text:未暂存");
});

for (const platform of ["ios", "android"] as const) {
  test(
    platform + " identifies a staged deletion and untracked addition with the file list hidden",
    async () => {
      const app = await open("./ssh-review.fixture.tsx", {
        platform,
        colorScheme: platform === "ios" ? "dark" : "light",
        width: 390,
        height: 844,
        reducedMotion: true,
      });
      await app.press("id:remote");
      await app.waitFor("text:+2");
      await app.press("id:review-file-mixed.txt");
      await app.press("id:review-file-gone.txt");
      await app.waitFor("text:已暂存");
      expect(app.shows("text:未暂存")).toBe(false);
      await app.press("id:review-file-gone.txt");
      await app.press("id:review-file-untracked.txt");
      await app.waitFor("text:未暂存");
      expect(app.shows("text:已暂存")).toBe(false);
    },
  );
}
