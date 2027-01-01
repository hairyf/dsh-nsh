import { open, expect, test } from "nsh/test";
for (const platform of ["android", "windows"] as const)
  test(`composer kernel ${platform}: select, restore without login, disable`, async () => {
    const app = await open("./picker.fixture.tsx", {
      platform,
      width: platform === "android" ? 360 : 960,
      height: 740,
      colorScheme: platform === "android" ? "light" : "dark",
      reducedMotion: true,
    });
    await app.waitFor("text:sidebar:0");
    expect(app.shows("id:chat-kernel")).toBe(false);
    await app.press("id:draft");
    await app.waitFor("id:chat-kernel");
    const trigger = app.layout("id:chat-kernel")!,
      effort = app.layout("id:chat-effort")!;
    expect(app.viewStyle("id:chat-kernel")).toEqual(app.viewStyle("id:chat-effort"));
    expect(trigger.height).toBe(effort.height);
    expect(trigger.x >= effort.x + effort.width).toBe(true);
    expect(trigger.y).toBe(effort.y);
    await app.press("id:chat-kernel");
    await app.waitFor("text:正在检测…");
    expect(app.layout("id:chat-kernel")).toEqual(trigger);
    expect(app.texts("id:chat-kernel")).toEqual(["选择内核"]);
    expect(app.shows("label:输入关键词筛选")).toBe(true);
    await app.waitFor("text:Claude Code");
    for (const label of ["模型", "提供商", "内核"]) expect(app.shows("text:" + label)).toBe(false);
    for (const label of ["可用", "点击登录", "重新检测"])
      expect(app.shows("text:" + label)).toBe(true);
    const first = app.layout("text:Codex")!,
      second = app.layout("text:Claude Code")!;
    const description = app.layout("text:OpenAI Codex CLI（app-server）")!;
    expect(description.y).toBeGreaterThan(first.y);
    expect(description.y + description.height).toBeLessThanOrEqual(second.y);
    expect(second.y >= first.y + first.height).toBe(true);
    await app.type("label:输入关键词筛选", "codex");
    expect(app.shows("text:Claude Code")).toBe(false);
    await app.keyboard.press("escape");
    await app.press("id:draft");
    await app.waitFor("id:chat-kernel", { state: "gone" });
    await app.press("id:kernel-command");
    await app.waitFor("text:可用");
    await app.press("text:可用");
    await app.waitFor("text:third-kernel-codex");
    await app.waitFor("text:codex-model");
    await app.press("id:kernel-command");
    await app.waitFor("text:正在检测…");
    expect(app.shows("id:chat-kernel")).toBe(false);
    await app.waitFor("text:恢复原模型");
    if (platform === "android") await app.press("text:恢复原模型");
    else await app.keyboard.press("enter");
    await app.waitFor("text:native");
    await app.waitFor("text:original");
    await app.press("id:kernel-command");
    await app.waitFor("text:Claude Code");
    await app.press("text:Claude Code");
    await app.waitFor("id:kernel-activate");
    expect(app.shows("text:original")).toBe(true);
    await app.press("id:kernel-activate");
    await app.waitFor("text:claude-model");
    await app.press("id:draft");
    await app.waitFor("id:chat-kernel");
    await app.press("id:disable");
    expect(app.shows("id:chat-kernel")).toBe(false);
  });

test("mobile kernel stays at the bottom right when session stats wrap", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    colorScheme: "dark",
    reducedMotion: true,
    host: { params: { stats: true } },
  });
  await app.press("id:draft");
  await app.waitFor("id:chat-kernel");
  for (const width of [320, 680, 390]) {
    await app.setViewport(width, 844);
    const permission = app.layout("id:chat-permission")!;
    const stats = app.layout("id:session-activity")!;
    const kernel = app.layout("id:chat-kernel")!;
    if (width === 320) expect(stats.y).toBeGreaterThan(permission.y);
    if (width === 680) expect(stats.y).toBe(permission.y);
    expect(kernel.y + kernel.height).toBe(stats.y + stats.height);
    expect(kernel.x + kernel.width).toBe(width - permission.x);
  }
});

test("resizing keeps the kernel on the permission row and reasoning beside the model", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:draft");
  await app.waitFor("id:chat-kernel");
  for (const width of [340, 960]) {
    await app.setViewport(width, 740);
    const permission = app.layout("id:chat-permission")!;
    const model = app.layout("id:chat-model")!;
    const effort = app.layout("id:chat-effort")!;
    const kernel = app.layout("id:chat-kernel")!;
    expect(kernel.y).toBe(permission.y);
    expect(model.y).toBe(effort.y);
    expect(model.y > permission.y).toBe(width === 340);
    expect(effort.x + effort.width).toBeLessThanOrEqual(kernel.x);
  }
});

test("recheck Antigravity, preserve original on failure and retry switch", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "windows",
    width: 430,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:kernel-command");
  await app.waitFor("text:Antigravity");
  await app.press("text:Antigravity");
  await app.waitFor("id:kernel-activate");
  await app.press("id:kernel-activate");
  await app.waitFor("text:error:Antigravity:内核操作失败，请重试。");
  expect(app.shows("id:kernel-dialog")).toBe(true);
  expect(app.shows("text:original")).toBe(true);
  await app.press("id:kernel-activate");
  await app.waitFor("text:agy-model");
});
test("fresh draft selects the default wire model and restores its previous effort", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "android",
    width: 360,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:draft");
  await app.press("id:chat-kernel");
  await app.waitFor("text:Codex");
  await app.press("text:Codex");
  await app.waitFor("text:draft:third-kernel-codex/default/-");
  expect(app.shows("text:original")).toBe(true);
  await app.press("id:chat-kernel");
  await app.waitFor("text:恢复原模型");
  await app.press("text:恢复原模型");
  await app.waitFor("text:draft:local/prior/high");
});
test("draft login enables switching without creating a session", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:draft");
  await app.press("id:chat-kernel");
  await app.waitFor("text:Claude Code");
  await app.press("text:Claude Code");
  await app.waitFor("id:kernel-activate");
  await app.press("id:kernel-activate");
  await app.waitFor("text:draft:third-kernel-claude/default/-");
  expect(app.shows("text:original")).toBe(true);
});
for (const platform of ["android", "windows"] as const)
  test(`${platform}: composer opens login choices and starts install with separate cancellation`, async () => {
    const width = platform === "android" ? 360 : 960;
    const app = await open("./picker.fixture.tsx", {
      platform,
      width,
      height: 740,
      colorScheme: platform === "android" ? "light" : "dark",
      reducedMotion: true,
    });
    await app.press("id:setup");
    await app.press("id:kernel-command");
    await app.waitFor("text:Codex");
    await app.press("text:Codex");
    await app.waitFor("id:kernel-api-key");
    const api = app.layout("id:kernel-api-key")!,
      chat = app.layout("id:kernel-chatgpt")!,
      close = app.layout("id:kernel-close")!;
    expect(api.x + api.width).toBeLessThan(chat.x);
    expect(chat.x + chat.width).toBeLessThan(close.x);
    expect(Math.abs(api.y - close.y)).toBeLessThan(3);
    expect(Math.abs(chat.y - close.y)).toBeLessThan(3);
    expect(app.shows("id:kernel-version")).toBe(true);
    await app.press("id:kernel-close");
    await app.press("id:kernel-command");
    await app.waitFor("text:Claude Code");
    await app.press("text:Claude Code");
    await app.waitFor("id:kernel-track");
    expect(app.shows("id:kernel-version")).toBe(false);
    expect(app.texts().join(" ")).not.toContain("npm");
    const cancel = app.layout("id:kernel-cancel")!,
      dismiss = app.layout("id:kernel-close")!;
    expect(cancel.x + cancel.width).toBeLessThan(dismiss.x);
    expect(Math.abs(cancel.y - dismiss.y)).toBeLessThan(3);
    await app.press("id:kernel-cancel");
    await app.waitFor("id:kernel-install");
    await app.press("id:kernel-close");
    expect(app.shows("text:original")).toBe(true);
  });
test("closing while Claude sign-in is starting cancels the returned job", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:late");
  await app.press("id:kernel-command");
  await app.waitFor("text:Claude Code");
  await app.press("text:Claude Code");
  await app.waitFor("id:kernel-x");
  await app.press("id:kernel-x");
  expect(app.shows("id:kernel-dialog")).toBe(false);
  await app.press("id:late");
  await app.waitFor("text:Late:late");
});

test("closing while switching devices never cancels the new device login", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:late");
  await app.press("id:kernel-command");
  await app.waitFor("text:Claude Code");
  await app.press("text:Claude Code");
  await app.waitFor("id:kernel-x");
  await app.press("id:kernel-x");
  await app.press("id:device");
  await app.waitFor("text:Device:B:other:pending");
  await app.press("id:late");
  await app.waitFor("text:Device:B:other:done");
  expect(app.shows("text:Late:other")).toBe(false);
});

test("picker keeps the original session and offers direct retry after a refused selection", async () => {
  const app = await open("./picker.fixture.tsx", {
    platform: "windows",
    width: 540,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:refuse");
  await app.press("id:kernel-command");
  await app.waitFor("text:Codex");
  await app.press("text:Codex");
  await app.waitFor("text:切换失败，点击重试");
  expect(app.shows("text:original")).toBe(true);
  expect(app.shows("id:chat-kernel")).toBe(false);
  await app.press("text:切换失败，点击重试");
  await app.waitFor("text:codex-model");
  await app.press("id:kernel-header");
  await app.waitFor("id:kernel-dialog");
  await app.press("id:kernel-x");
  expect(app.shows("text:codex-model")).toBe(true);
});
