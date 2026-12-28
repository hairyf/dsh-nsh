import { expect, open, test } from "nsh/test";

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
