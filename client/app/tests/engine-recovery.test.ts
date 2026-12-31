import { expect, open, test } from "nsh/test";

test("the first local install shows real progress and switches registry without a second launch", async () => {
  const app = await open("./engine-recovery.fixture.tsx", {
    platform: "windows",
    width: 430,
    height: 590,
    colorScheme: "dark",
    host: { params: { source: true, active: true } },
  });
  await app.waitFor("text:正在本机安装 DSH");
  await app.waitFor("text:DSH 0.4.0-rc.1 · npm 官方源");
  await app.waitFor("text:正在通过 npm 安装 DSH · 已处理 42 个包 · 已用时 17 秒");
  await app.press("id:install-npmmirror");
  await app.waitFor("text:DSH 0.4.0-rc.1 · 国内镜像 npmmirror");
  await app.press("id:install-npm");
  await app.waitFor("text:DSH 0.4.0-rc.1 · npm 官方源");
});

test("switching registry from a timeout retries in the same launch mode", async () => {
  const app = await open("./engine-recovery.fixture.tsx", {
    platform: "windows",
    width: 920,
    height: 760,
    host: { params: { source: true } },
  });
  await app.waitFor("text:DSH 安装失败");
  await app.waitFor("text:连接下载源超时，请检查网络或切换下载源重试。");
  await app.press("text:查看并处理");
  await app.press("id:install-npmmirror");
  await app.waitFor("text:started:1:true");
});

for (const platform of ["windows", "android"] as const) {
  test(platform + " requires consent before switching from incompatible DSH", async () => {
    const app = await open("./engine-recovery.fixture.tsx", {
      platform,
      width: platform === "android" ? 360 : 960,
      height: 780,
      reducedMotion: true,
    });
    await app.waitFor("text:安装兼容版本");
    expect(
      app.texts().some((text) => text.includes("0.2.2-rc.2") && text.includes("0.3.0-rc.x")),
    ).toBe(true);
    await app.press("text:安装兼容版本");
    await app.waitFor("text:无法选择兼容版本，请重试。");
    await app.press("text:安装兼容版本");
    await app.waitFor("text:started:2:true");
  });
}

test("retry after manually switching DSH does not install a managed runtime", async () => {
  const app = await open("./engine-recovery.fixture.tsx", {
    platform: "windows",
    width: 420,
    height: 560,
    reducedMotion: true,
  });
  await app.press("text:重试");
  await app.waitFor("text:started:0:true");
});

test("desktop startup shows npm activity in a centered alert with a title bar", async () => {
  const app = await open("./engine-recovery.fixture.tsx", {
    platform: "windows", width: 1200, height: 800, reducedMotion: true,
    host: { params: { install: true } },
  });
  await app.setColorScheme("dark");
  await app.press("text:重试");
  await app.waitFor("text:正在通过 npm 安装 DSH · 已处理 42 个包 · 已用时 17 秒");
  const card = app.layout("id:startup-alert")!;
  expect(Math.abs(card.y + card.height / 2 - 400)).toBeLessThanOrEqual(1);
  expect(app.layout("id:startup-title-drag")!.width).toBe(1200);
  expect(app.shows("text:取消")).toBe(false);
  expect(app.shows("text:正在重试…")).toBe(false);
  await app.keyboard.press("escape");
  expect(app.shows("id:startup-alert")).toBe(true);
});

test("desktop startup keeps a title bar in both the alert and recovery page", async () => {
  const app = await open("./engine-recovery.fixture.tsx", {
    platform: "windows", width: 420, height: 560, reducedMotion: true,
    host: { params: { install: true, details: true } },
  });
  await app.waitFor("id:startup-alert");
  const title = app.layout("id:startup-title-drag")!;
  expect(title.y).toBe(0);
  expect(title.width).toBe(420);
  expect(title.height).toBeGreaterThan(0);
  expect(title.height).toBeLessThan(app.layout("id:startup-alert")!.y);
  await app.press("text:查看并处理");
  await app.waitFor("id:startup-recovery");
  expect(app.layout("id:startup-title-drag")!.height).toBe(title.height);
  await app.press("text:重试");
  await app.waitFor("text:正在通过 npm 安装 DSH · 已处理 42 个包 · 已用时 17 秒");
  expect(app.shows("text:正在重试…")).toBe(false);
  await app.keyboard.press("escape");
  expect(app.shows("id:startup-recovery")).toBe(true);
});
