import { open, expect, test, type App } from "nsh/test";

function checkDialog(app: App, ...actions: string[]) {
  const box = (id: string) => app.layout(`id:kernel-${id}`)!;
  const card = box("dialog"),
    title = box("title"),
    brand = box("brand"),
    desc = box("description");
  expect(title.y + title.height).toBeLessThanOrEqual(desc.y + 1);
  expect(desc.y + desc.height).toBeLessThanOrEqual(brand.y + 1);
  expect(box("x").x).toBeGreaterThan(title.x);
  const close = box("close");
  const inset = card.x + card.width - close.x - close.width;
  expect(inset).toBeGreaterThan(0);
  expect(inset).toBeLessThan(32);
  expect(close.y + close.height).toBeLessThan(card.y + card.height);
  const buttons = [...actions, "close"].map(box);
  const footer = box("actions");
  const fits = buttons.reduce((sum, b) => sum + b.width, actions.length * 8) <= footer.width;
  for (const [i, button] of buttons.entries()) {
    expect(button.x).toBeGreaterThan(card.x);
    expect(button.y).toBeGreaterThanOrEqual(brand.y + brand.height);
    const prior = buttons[i - 1];
    if (!prior) continue;
    if (fits || Math.abs(button.y - prior.y) < 3) {
      expect(button.x).toBeGreaterThan(prior.x + prior.width);
      expect(Math.abs(button.y + button.height / 2 - prior.y - prior.height / 2)).toBeLessThan(3);
    } else {
      expect(button.y).toBeGreaterThan(prior.y + prior.height);
      expect(Math.abs(prior.x + prior.width - close.x - close.width)).toBeLessThan(3);
    }
  }
}
for (const platform of ["android", "windows"] as const) {
  const width = platform === "android" ? 360 : 960,
    height = 740;
  const launch = () =>
    open("./settings.fixture.tsx", {
      platform,
      width,
      height,
      colorScheme: platform === "android" ? "dark" : "light",
      reducedMotion: true,
    });
  test(`${platform}: settings check the source on mount and confirm the executable before uninstall`, async () => {
    const app = await launch();
    await app.waitFor("text:Upgrade 1.2.0");
    expect(app.shows("text:Back to plugins")).toBe(true);
    expect(app.shows("text:Sign in")).toBe(true);
    expect(app.shows("text:Install")).toBe(true);
    expect(app.shows("text:v1.0.0")).toBe(true);
    await app.press("id:kernel-uninstall-codex");
    await app.waitFor("text:Uninstall Codex?");
    expect(app.texts()).toContain("/host/codex");
    await app.press("id:kernel-uninstall-cancel");
    expect(app.shows("id:kernel-dialog")).toBe(false);
    await app.waitFor("text:actions:check");
    await app.press("id:kernel-uninstall-codex");
    await app.press("id:kernel-uninstall-confirm");
    await app.waitFor("text:actions:check,uninstall");
    expect(app.shows("id:kernel-dialog")).toBe(false);
  });
  test(`${platform}: centered Codex choices only sign in on request`, async () => {
    const app = await launch();
    await app.waitFor("id:kernel-manage-codex");
    await app.press("id:kernel-manage-codex");
    await app.waitFor("id:kernel-api-key");
    checkDialog(app, "api-key", "chatgpt");
    const version = app.layout("id:kernel-version")!,
      brand = app.layout("id:kernel-brand")!;
    expect(version.x).toBeGreaterThan(brand.x);
    expect(version.y).toBeGreaterThanOrEqual(brand.y);
    expect(version.y + version.height).toBeLessThanOrEqual(brand.y + brand.height);
    const size = app.layout("id:kernel-dialog")!;
    expect(Math.abs(size.width - Math.min(width * 0.92, 380))).toBeLessThan(4);
    if (platform === "windows") {
      expect(Math.abs(size.height - 222)).toBeLessThan(10);
      expect(Math.abs(app.layout("id:kernel-title")!.x - size.x - 24)).toBeLessThan(3);
    }
    expect(size.height).toBeLessThan(height * 0.75);
    expect(Math.abs(size.x + size.width / 2 - width / 2)).toBeLessThan(3);
    expect(Math.abs(size.y + size.height / 2 - height / 2)).toBeLessThan(3);
    await app.press("id:kernel-close");
    await app.waitFor("text:actions:check");
    await app.press("id:kernel-manage-codex");
    await app.press("id:kernel-chatgpt");
    await app.waitFor("text:ABCD-1234");
    expect(app.shows("id:kernel-cancel")).toBe(false);
    await app.press("id:kernel-x");
    await app.waitFor("text:actions:check,device-code,cancel");
    expect(app.shows("id:kernel-dialog")).toBe(false);
    await app.press("id:kernel-manage-codex");
    await app.press("id:kernel-api-key");
    await app.waitFor("id:kernel-login-input");
    expect(app.shows("id:kernel-submit")).toBe(true);
    await app.press("id:kernel-close");
    await app.waitFor("text:actions:check,device-code,cancel,api-key,cancel");
  });
  test(`${platform}: settings install inline with progress and explicit cancellation`, async () => {
    const app = await launch();
    await app.waitFor("id:kernel-install-claude");
    await app.press("id:kernel-install-claude");
    await app.waitFor("id:kernel-track");
    expect(app.shows("id:kernel-dialog")).toBe(false);
    await app.waitFor("text:55%");
    const progress = app.layout("id:kernel-progress")!,
      track = app.layout("id:kernel-track")!;
    expect(track.width).toBeGreaterThan(progress.width * 0.75);
    expect(track.y).toBeGreaterThan(app.layout("id:kernel-cancel-claude")!.y);
    expect(app.texts().join(" ")).not.toContain("npm");
    await app.press("id:kernel-cancel-claude");
    await app.waitFor("id:kernel-install-claude");
    await app.waitFor("text:actions:check,start,cancel");
  });
}
