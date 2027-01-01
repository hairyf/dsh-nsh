import { expect, open, test } from "nsh/test";

const fixture = "./runtime-onboarding.fixture.tsx";
async function draft() {
  const app = await open(fixture, {
    platform: "windows",
    width: 1120,
    height: 850,
    reducedMotion: true,
  });
  await app.waitFor("id:onboarding-other-providers");
  await app.press("id:onboarding-other-providers");
  await app.waitFor("id:provider-deepseek-custom");
  await app.press("id:provider-deepseek-custom");
  await app.type("id:provider-key", "fixture-only");
  return app;
}

test("saving an early key waits through failure and commits once with the live revision", async () => {
  const app = await draft();
  await app.press("id:key-save");
  await app.waitFor("id:runtime-install");
  await app.keyboard.press("f6");
  await app.waitFor("id:runtime-retry");
  await app.press("id:runtime-retry");
  await app.waitFor("text:正在解析依赖");
  await app.waitFor("text:已解析 42 个包");
  await app.waitFor("text:已用时 17 秒");
  await app.keyboard.press("f7");
  await app.waitFor("text:运行环境已就绪");
  await app.waitFor("text:writes:1");
});

test("returning to the draft cancels automatic save and keeps the key across connection", async () => {
  const app = await draft();
  await app.press("id:key-save");
  await app.waitFor("id:runtime-back");
  await app.press("id:runtime-back");
  await app.keyboard.press("f7");
  await app.waitFor("id:key-save");
  expect(app.enabled("id:key-save")).toBe(true);
  await app.press("id:key-save");
  await app.waitFor("text:writes:1");
});

test("a pending key is discarded when the owner changes", async () => {
  const app = await draft();
  await app.press("id:key-save");
  await app.waitFor("id:runtime-install");
  await app.keyboard.press("f8");
  await app.waitFor("text:writes:0");
});

test("an older installation goes straight to the upgrade page", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 430,
    height: 680,
    reducedMotion: true,
    host: { params: { stage: "upgrade" } },
  });
  await app.waitFor("text:DSH 0.3.0-rc.5 → 0.4.0-rc.1");
  expect(app.shows("id:runtime-back")).toBe(false);
  await app.press("text:自动");
  await app.press("role:option[自定义]");
  await app.type("id:runtime-registry", "https://registry.example.org");
  await app.type("id:runtime-node-mirror", "https://node.example.org/dist");
  await app.press("id:runtime-apply");
  await app.waitFor("text:自定义");
});

test("an existing host goes straight to missing tools without reopening setup or an upgrade", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1120,
    height: 850,
    reducedMotion: true,
    host: { params: { stage: "existing" } },
  });
  await app.waitFor("id:runtime-pnpm");
  await app.waitFor("text:68%");
  await app.waitFor("text:2.3 MB/s");
  expect(app.shows("id:onboarding-other-providers")).toBe(false);
  expect(app.shows("text:正在升级 DSH")).toBe(false);
});
