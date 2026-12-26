import { expect, open, test } from "nsh/test";

test("terminal: /kernel filters and applies effort to the opening session", async () => {
  const app = await open("./kernel.fixture.tsx", { width: 640, height: 560 });
  await app.waitFor("id:tui-overlay-filter");
  await app.type("id:tui-overlay-filter", "Model settings");
  await app.keyboard.press("enter");
  await app.type("id:tui-overlay-filter", "High");
  await app.keyboard.press("enter");
  await app.waitFor("first/codex/m/high");
  expect(app.shows("id:tui-overlay")).toBe(false);
});

test("terminal: /kernel closes on session change without selecting", async () => {
  const app = await open("./kernel.fixture.tsx", { width: 640, height: 560 });
  await app.waitFor("id:tui-overlay-filter");
  await app.press("id:switch-session");
  await app.waitUntil(() => !app.shows("id:tui-overlay"));
  expect(app.shows("none")).toBe(true);
});

test("terminal: /kernel installation requires explicit confirmation", async () => {
  const app = await open("./kernel.fixture.tsx", { width: 640, height: 560 });
  await app.waitFor("id:tui-overlay-filter");
  await app.type("id:tui-overlay-filter", "Install Claude");
  await app.keyboard.press("enter");
  expect(app.shows("none")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitFor("claude/start");
  expect(app.shows("id:tui-overlay")).toBe(true);
});

test("terminal: /kernel on a draft selects Default and restores without a session RPC", async () => {
  const app = await open("./kernel.fixture.tsx", { width: 640, height: 560 });
  await app.waitFor("id:tui-overlay-filter");
  await app.keyboard.press("escape");
  await app.press("id:open-draft");
  await app.waitFor("id:tui-overlay-filter");
  await app.type("id:tui-overlay-filter", "Ready");
  await app.keyboard.press("enter");
  await app.waitFor("third-kernel-codex/default/undefined");
  await app.press("id:reopen");
  await app.waitFor("id:tui-overlay-filter");
  await app.type("id:tui-overlay-filter", "Codex");
  await app.keyboard.press("enter");
  await app.waitFor("local/prior/high");
  expect(app.shows("none")).toBe(true);
});
test("terminal: /kernel cancels, retries and submits only the current manual login", async () => {
  const app = await open("./kernel.fixture.tsx", { width: 640, height: 560 });
  const enterCode = async () => {
    await app.waitFor("id:tui-overlay-filter");
    await app.type("id:tui-overlay-filter", "authorization code");
    await app.keyboard.press("enter");
    await app.waitFor("id:tui-overlay-secret");
    expect(app.shows("id:tui-overlay-filter")).toBe(false);
  };
  await enterCode();
  await app.type("id:tui-overlay-secret", "discard");
  await app.keyboard.press("escape");
  await enterCode();
  await app.keyboard.press("enter");
  expect(app.shows("id:tui-overlay-secret")).toBe(true);
  await app.type("id:tui-overlay-secret", "invalid");
  await app.keyboard.press("enter");
  await app.waitFor("agy/rejected");
  await enterCode();
  await app.type("id:tui-overlay-secret", "  fixture-code  ");
  await app.press("id:tui-overlay-submit");
  await app.waitFor("agy/submit");
  expect(app.shows("id:tui-overlay-secret")).toBe(false);
  expect(app.shows("id:tui-overlay")).toBe(true);
});

test("terminal: /kernel drops a pending manual code on session change", async () => {
  const app = await open("./kernel.fixture.tsx", { width: 640, height: 560 });
  await app.waitFor("id:tui-overlay-filter");
  await app.type("id:tui-overlay-filter", "authorization code");
  await app.keyboard.press("enter");
  await app.waitFor("id:tui-overlay-secret");
  await app.type("id:tui-overlay-secret", "fixture-code");
  await app.press("id:switch-session");
  await app.waitUntil(() => !app.shows("id:tui-overlay"));
  expect(app.shows("none")).toBe(true);
});
