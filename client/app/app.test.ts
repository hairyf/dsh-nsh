import { splitWorkspaceImages } from "../components/longbridge/markdown-images";
import { expect, open, test } from "nsh/test";
import { blocks, tableCells } from "../components/longbridge/markdown";
import { highlight } from "../components/longbridge/code";

test("Markdown: workspace screenshot links and inline images share a preview", () => {
  const source = "[查看浅色](</G:/Projects/dsh-nsh/.nsh/qa light.png>) · [查看深色](file:///G:/Projects/dsh-nsh/qa%20dark.png)\n\n![附件](./assets/photo.jpg)";
  expect(blocks(source).flatMap(splitWorkspaceImages)).toEqual([
    { kind: "workspace-image", label: "查看浅色", text: "G:/Projects/dsh-nsh/.nsh/qa light.png" },
    { kind: "workspace-image", label: "查看深色", text: "G:/Projects/dsh-nsh/qa dark.png" },
    { kind: "workspace-image", label: "附件", text: "./assets/photo.jpg" },
  ]);
});

test("Markdown: code, web images and unfinished links are not workspace reads", () => {
  const source =
    "`![example](a.png)` ![remote](https://example.org/b.png) [doc](notes.md) [pending](c.png";
  const original = blocks(source);
  expect(original.flatMap(splitWorkspaceImages)).toEqual(original);
});

test("Longbridge: fenced streaming text, table separators, list depth and lossless code", () => {
  const content = "const name = '你好'; // keep spacing";
  const parsed = blocks("# Header\n\n- [x] one\n  - two\n\n```ts\n" + content, true);
  expect(parsed.map(x => x.kind)).toEqual(["heading", "list", "code"]);
  expect(parsed[1].items?.map(x => x.depth)).toEqual([0, 1]);
  expect(parsed[1].items?.[0].checked).toBe(true);
  expect(tableCells("| a\\|b | `x|y` | 中文 |")).toEqual(["a|b", "`x|y`", "中文"]);
  expect(highlight(parsed[2].text, "ts").map(x => x.text).join("")).toBe(content);
});

test("desktop: navigation stays on the selected destination and local search stays inline", async () => {
  const app = await open("./tests/detail-panel.fixture.tsx", { platform: "windows", width: 1280, height: 800, reducedMotion: true });
  await app.waitFor("id:app-composer-input");
  expect(app.shows("id:app-session-search")).toBe(false);
  await app.press("id:app-search-toggle");
  await app.waitFor("id:app-session-search");
  await app.press("id:app-search-close");
  await app.press("id:app-nav-devices");
  await app.waitFor("id:app-devices-page");
  await app.press("id:app-nav-schedules");
  await app.waitFor("id:schedules-list-pane");
  expect(app.shows("id:app-nav-agents")).toBe(false);
  expect(app.shows("id:app-account-menu")).toBe(false);
  await app.press("id:app-nav-chats");
  await app.waitFor("id:app-composer-input");
  await app.type("id:app-composer-input", "draft only");
  expect(app.value("id:app-composer-input")).toBe("draft only");
});

for (const platform of ["windows", "android"] as const)
  test(`sidebar placement: ${platform}`, async () => {
    const app = await open("./tests/detail-panel.fixture.tsx", {
      platform,
      width: 500,
      height: 802,
      reducedMotion: true,
    });
    await app.waitFor("id:chat-open-drawer");
    expect(app.shows("id:mobile-onboarding-devices")).toBe(false);
    expect(app.shows("id:mobile-connection-welcome")).toBe(false);
    expect(app.shows("id:startup-recovery")).toBe(false);
    expect(app.count("id:chat-open-drawer")).toBe(1);
    const key = app.layout("id:chat-open-drawer")!;
    const pill = app.layout("id:chat-title-pill")!;
    expect(key.x + key.width <= pill.x).toBe(true);
    expect(Math.abs(key.y + key.height / 2 - pill.y - pill.height / 2)).toBeLessThanOrEqual(1);
    await app.press("id:chat-open-drawer");
    await app.waitFor("id:app-nav-devices");
    expect(app.shows("id:app-account-menu")).toBe(false);
    await app.press("id:app-nav-devices");
    await app.waitFor(platform === "windows" ? "id:app-devices-page" : "id:mobile-host-sheet");
    if (platform === "android") {
      await app.press("id:host-manage-devices");
      await app.waitFor("id:mobile-devices-switch-local");
      await app.press("id:mobile-devices-switch-local");
      await app.waitFor("id:local-install-done");
      expect(app.texts("id:local-install-status")).toEqual(["Installed · Running"]);
      expect(app.shows("id:local-install-start")).toBe(false);
      expect(app.shows("id:local-install-retry")).toBe(false);
      await app.press("id:local-install-remote");
      await app.waitFor("id:mobile-scan-submit");
      expect(app.shows("id:mobile-pair-input")).toBe(false);
      expect(app.shows("id:mobile-onboarding-devices")).toBe(false);
    }
  });

test("desktop: settings and chat share the same collapsible sidebar", async () => {
  const app = await open("./tests/detail-panel.fixture.tsx", { platform: "windows", width: 1280, height: 800, reducedMotion: true });
  await app.waitFor("id:app-nav-devices");
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-sidebar-search");
  const expanded = app.layout("id:settings-sidebar")!.width;
  await app.press("id:desktop-fold");
  expect(app.shows("id:settings-sidebar")).toBe(false);
  expect(app.layout("id:app-main-surface")!.x).toBe(0);
  expect(app.shows("id:settings-sidebar-search")).toBe(false);
  await app.keyboard.press("mod+k");
  await app.waitFor("id:settings-sidebar-search");
  await app.press("id:settings-nav-environment");
  await app.waitFor("id:app-environment-page");
  await app.press("id:settings-back-to-app");
  await app.waitFor("id:app-nav-settings");
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-nav-display");
  await app.waitFor("id:settings-sidebar-search");
  expect(app.layout("id:settings-sidebar")!.width).toBe(expanded);
  await app.press("id:settings-back-to-app");
  await app.waitFor("id:app-nav-devices");
});

test("desktop: settings switches left sidebar into settings navigation without bots", async () => {
  const app = await open("./tests/detail-panel.fixture.tsx", { platform: "windows", width: 1280, height: 800, reducedMotion: true });
  await app.waitFor("id:app-composer-input");
  expect(app.shows("id:account-refresh")).toBe(false);
  expect(app.shows("id:app-nav-features")).toBe(false);
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-sidebar");
  expect(app.shows("id:settings-back-to-app")).toBe(true);
  expect(app.shows("id:settings-nav-display")).toBe(true);
  expect(app.texts().some((t) => t.includes("机器人") || t === "Bots")).toBe(false);
  expect(app.shows("id:settings-nav-language")).toBe(false);
  const entries = ["display", "appearance", "shortcuts", "personal", "providers", "environment", "about"];
  expect(app.shows("id:settings-nav-mcp")).toBe(false);
  expect(app.texts("id:settings-group-general")).toEqual(["Preferences"]);
  expect(app.texts("id:settings-group-runtime")).toEqual(["Runtime"]);
  expect(app.texts("id:settings-nav-personal").join("")).toContain("Execution");
  expect(app.shows("id:settings-nav-updates")).toBe(false);
  const positions = entries.map(id => app.layout(`id:settings-nav-${id}`)!.y);
  expect(positions.every((y,i) => !i || positions[i-1] < y)).toBe(true);
  for (const id of ["models", "system", "runtime", "agents", "plugins", "features", "devices", "schedules"]) expect(app.shows(`id:settings-nav-${id}`)).toBe(false);
  // Start from Chinese so pressing English cannot pass on the fixture's default.
  await app.press("id:settings-choice-language");
  await app.press("id:app-lang-zh");
  await app.waitFor("text:界面语言");
  await app.press("id:settings-choice-language");
  await app.waitFor("id:app-lang-en");
  await app.press("id:app-lang-en");
  await app.waitFor("text:Language");
  await app.waitFor("id:app-settings-display-page >> text:General");
  await app.press("id:settings-choice-language");
  await app.press("id:app-lang-zh");
  await app.waitFor("text:界面语言");
  await app.waitFor("id:app-settings-display-page >> text:通用");
  expect(app.texts("id:settings-group-general")).toEqual(["偏好设置"]);
  expect(app.shows("id:work-preferences")).toBe(false);
  await app.press("id:settings-nav-appearance");
  await app.waitFor("id:work-preferences");
  expect(app.shows("id:settings-segment-appearance")).toBe(false);
  for (const label of ["执行", "提供商", "环境"]) expect(app.shows(`text:${label}`)).toBe(true);
  expect(app.texts("id:settings-group-runtime")).toEqual(["运行"]);
  await app.type("id:settings-sidebar-search", "执行");
  expect(app.shows("id:settings-nav-providers")).toBe(false);
  await app.press("id:settings-nav-personal");
  await app.waitFor("id:app-settings-personal-page >> text:执行");
  await app.press("label:清除搜索");
  await app.waitFor("text:新会话默认权限");
  await app.press("id:settings-nav-environment");
  await app.waitFor("id:app-environment-page");
  expect(app.shows("id:agent-controls")).toBe(false);
  expect(app.shows("text:运行诊断")).toBe(true);
  await app.type("id:settings-sidebar-search", "内部测试版");
  expect(app.shows("id:settings-nav-environment")).toBe(false);
  await app.press("id:settings-nav-about");
  await app.waitFor("id:app-about-page");
  expect(app.shows("id:update-automatic")).toBe(true);
  expect(app.shows("id:update-preview")).toBe(true);
  await app.press("label:清除搜索");
  await app.press("text:致谢");
  await app.waitFor("id:app-about-credits-page");
  await app.press("id:about-back");
  await app.waitFor("id:settings-app-update");
  await app.type("id:settings-sidebar-search", "language");
  expect(app.shows("id:settings-nav-providers")).toBe(false);
  await app.press("id:settings-nav-display");
  await app.waitFor("id:app-settings-display-page");
  await app.setViewport(457, 802);
  await app.waitFor("id:compact-page-back");
  await app.press("id:compact-page-back");
  await app.waitFor("id:settings-entry-display");
  await app.setViewport(1280, 800);
  await app.waitFor("id:settings-sidebar");
  await app.press("id:settings-back-to-app");
  await app.waitFor("id:dsh-nsh-sidebar");
  await app.waitFor("id:app-composer-input");
});

for (const platform of ["windows", "android"] as const) test(`compact ${platform}: settings opens a full directory and goes back one level`, async () => {
  const app = await open(platform === "android" ? "./tests/mobile-failure.fixture.tsx" : "./tests/detail-panel.fixture.tsx", { platform, width: 457, height: 802, reducedMotion: true });
  if (platform === "android") {
    await app.waitFor("id:mobile-scan-submit");
    expect(app.shows("id:app-composer-input")).toBe(false);
    return;
  }
  const input = "id:app-composer-input";
  await app.waitFor(input);
  expect(app.shows("id:desktop-title-drag")).toBe(platform === "windows");
  await app.type(input, "unsent");
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-nav-devices");
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-entry-display");
  expect(app.shows("id:settings-entry-files")).toBe(true);
  for (const id of ["features", "devices", "schedules"]) expect(app.shows(`id:settings-entry-${id}`)).toBe(false);
  await app.type("id:settings-search", "updates");
  expect(app.shows("id:settings-entry-updates")).toBe(false);
  await app.press("id:settings-entry-about");
  await app.waitFor("id:update-preview");
  await app.scroll("id:app-about-page", 800);
  await app.press("text:Third-party licenses");
  await app.press("id:license-1");
  await app.waitFor("id:license-text");
  await app.press("id:compact-page-back");
  await app.waitFor("id:license-1");
  await app.press("id:compact-page-back");
  await app.waitFor("id:app-about-page");
  await app.press("id:compact-page-back");
  await app.press("id:settings-entry-appearance");
  await app.waitFor("id:settings-choice-appearance");
  expect(app.shows("id:settings-choice-size")).toBe(true);
  await app.press("id:compact-page-back");
  await app.waitFor("id:settings-entry-providers");
  await app.press("id:settings-entry-providers");
  await app.waitFor("id:app-providers-page");
  await app.press("id:compact-page-back");
  await app.waitFor("id:settings-entry-display");
  await app.press("id:compact-page-back");
  await app.waitFor(input);
  expect(app.value(input)).toBe("unsent");
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-nav-schedules");
  await app.press("id:app-nav-schedules");
  await app.waitFor("id:schedules-list-pane");
  await app.press("id:compact-page-back");
  await app.waitFor(input);
  expect(app.value(input)).toBe("unsent");
});

test("phone: without a remembered device, launch offers scan or manual pairing", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:mobile-scan-submit");
  expect(app.storage()["mobile.connection.v1"]).toBeUndefined();
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.count("id:app-devices-page")).toBe(1);
  expect(app.texts("id:mobile-connection-welcome")).toEqual(["Welcome to"]);
  expect(app.texts("id:mobile-connection-title")).toEqual(["DSH NSH"]);
  expect(app.texts("id:mobile-method-tabs")).toEqual(["ScanRemoteLANSSH"]);
  expect(app.accessibility("id:mobile-method-scan")?.selected).toBe(true);
  expect(app.texts("id:mobile-connection-description")).toEqual(["Use the same sign-in method as on your remote device."]);
  expect(app.shows("id:mobile-pair-input")).toBe(false);
  expect(app.shows("id:mobile-pair-submit")).toBe(false);
  const scan = app.layout("id:mobile-scan-submit")!;
  const toggle = app.layout("id:mobile-pair-toggle")!;
  expect(scan.y + scan.height).toBeLessThanOrEqual(toggle.y);
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:mobile-pair-input");
  expect(app.shows("id:mobile-method-tabs")).toBe(true);
  expect(app.shows("id:mobile-scan-submit")).toBe(false);
  expect(app.shows("text:Back to scan")).toBe(true);
  expect(app.shows("text:Pair and connect")).toBe(true);
  const field = app.layout("id:mobile-pair-input")!;
  const submit = app.layout("id:mobile-pair-submit")!;
  expect(field.y + field.height).toBeLessThanOrEqual(submit.y);
  expect(submit.y + submit.height).toBeLessThanOrEqual(app.layout("id:mobile-pair-toggle")!.y);
  expect(Math.abs(submit.width - scan.width)).toBeLessThanOrEqual(1);
  expect(app.enabled("id:mobile-pair-submit")).toBe(false);
  await app.press("id:mobile-pair-toggle");
  await app.waitUntil(() => !app.shows("id:mobile-pair-input"));
  expect(app.shows("id:mobile-pair-submit")).toBe(false);
  expect(app.shows("id:mobile-scan-submit")).toBe(true);
  expect(app.shows("id:onboarding-run-local")).toBe(true);
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: local setup can switch to pairing without entering disconnected chat", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 390, height: 844, reducedMotion: true });
  expect(app.shows("id:app-composer-input")).toBe(false);
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:onboarding-run-local");
  await app.waitFor("id:mobile-local-install");
  expect(app.shows("id:local-install-start")).toBe(true);
  await app.press("id:local-install-remote");
  await app.waitFor("id:app-devices-page");
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:mobile-pair-input");
  expect(app.shows("id:mobile-pair-input")).toBe(true);
  expect(app.shows("id:mobile-pair-submit")).toBe(true);
  expect(app.shows("id:mobile-devices-switch-local")).toBe(false);
  expect(app.texts().some((t) => t === "Connect a phone" || t === "Enable pairing here")).toBe(false);
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:onboarding-run-local");
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: failed local start stays in setup with retry, back and pairing", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:onboarding-run-local");
  await app.press("id:onboarding-run-local");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-error");
  expect(app.shows("id:startup-recovery")).toBe(false);
  await app.press("id:local-install-retry");
  await app.waitFor("id:local-install-error");
  expect(app.shows("id:startup-recovery")).toBe(false);
  await app.press("id:local-install-remote");
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:onboarding-run-local");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-error");
  await app.press("id:local-install-remote");
  await app.waitFor("id:mobile-method-ssh");
  await app.press("id:mobile-method-ssh");
  await app.waitFor("id:mobile-ssh-form");
  expect(app.shows("id:devices-ssh-address")).toBe(true);
  expect(app.shows("id:devices-ssh-card")).toBe(false);
  expect(app.shows("id:mobile-pair-input")).toBe(false);
  await app.press("id:mobile-method-scan");
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:mobile-pair-input");
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: Remote always opens sign-in inline with providers and optional server settings", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 360, height: 800, reducedMotion: true });
  await app.waitFor("id:mobile-method-remote");
  const title = app.layout("id:mobile-connection-title")!, tabs = app.layout("id:mobile-method-tabs")!;
  const scan = app.layout("id:mobile-scan-submit")!;
  const openRemote = async () => {
    await app.press("id:mobile-method-remote");
    await app.waitFor("id:mobile-remote-form");
    expect(app.accessibility("id:mobile-method-remote")?.selected).toBe(true);
    expect(app.texts("id:mobile-connection-title")).toEqual(["DSH NSH"]);
    expect(Math.abs(app.layout("id:mobile-connection-title")!.y - title.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(app.layout("id:mobile-method-tabs")!.y - tabs.y)).toBeLessThanOrEqual(1);
    const form = app.layout("id:mobile-remote-form")!;
    expect(Math.abs(form.x - scan.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(form.y - scan.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(form.width - scan.width)).toBeLessThanOrEqual(1);
    expect(app.shows("id:mobile-remote-toggle")).toBe(false);
    expect(app.shows("id:devices-remote-expand")).toBe(false);
    expect(app.shows("id:devices-remote-account-card")).toBe(false);
    expect(app.shows("text:Collapse")).toBe(false);
    expect(app.count("text:Sign in")).toBe(1);
    for (const id of ["email-input", "password-input", "password-submit"]) {
      expect(app.shows(`id:devices-remote-${id}`)).toBe(true);
    }
    expect(app.shows("id:devices-remote-server-input")).toBe(false);
    await app.scroll("id:app-devices-page", 1000);
    for (const id of ["GitHub", "知乎", "Google", "QQ", "DSBot"]) expect(app.shows(`id:devices-remote-oauth-${id}`)).toBe(true);
  };
  await openRemote();
  await app.press("id:mobile-remote-edit-server");
  await app.waitFor("id:devices-remote-server-input");
  expect(app.shows("id:devices-remote-email-input")).toBe(false);
  expect(app.value("id:devices-remote-server-input")).toBe("https://dsh.r2049.cn");
  expect(app.shows("id:devices-remote-server-apply")).toBe(true);
  await app.press("id:mobile-remote-edit-server");
  await app.waitFor("id:devices-remote-email-input");
  expect(app.shows("id:devices-remote-server-input")).toBe(false);
  expect(app.shows("id:devices-remote-password-input")).toBe(true);
  expect(Math.abs(app.layout("id:mobile-method-tabs")!.y - tabs.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(app.layout("id:mobile-remote-form")!.y - scan.y)).toBeLessThanOrEqual(1);
  await app.press("id:mobile-method-scan");
  await app.waitFor("id:mobile-scan-submit");
  expect(app.shows("id:mobile-remote-form")).toBe(false);
  await openRemote();
});

test("phone: Remote fields remain reachable on a small screen with the keyboard up", async () => {
  const width = 320, height = 568, keyboard = 240;
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width, height, reducedMotion: true });
  await app.waitFor("id:mobile-method-remote");
  await app.press("id:mobile-method-remote");
  const email = "id:devices-remote-email-input", password = "id:devices-remote-password-input";
  await app.waitFor(email);
  const welcome = app.layout("id:mobile-connection-welcome")!, logo = app.layout("id:mobile-connection-logo")!;
  expect(welcome.clipped || logo.clipped).toBe(false);
  expect(welcome.x + welcome.width).toBeLessThanOrEqual(logo.x);
  await app.setKeyboardHeight(keyboard);
  expect(app.shows("id:mobile-connection-logo")).toBe(false);
  expect(app.shows("id:mobile-connection-welcome")).toBe(false);
  const tabs = app.layout("id:mobile-method-tabs")!;
  for (const id of ["mobile-connection-title", "mobile-connection-description"]) {
    const box = app.layout(`id:${id}`)!;
    expect(box.hidden || box.clipped).toBe(false);
    expect(Math.abs(box.x - tabs.x)).toBeLessThanOrEqual(1);
    expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
  }
  await app.scroll("id:app-devices-page", Math.max(0, app.layout(email)!.y - 32));
  for (const [selector, text] of [[email, "user@example.invalid"], [password, "test-only"]]) {
    await app.type(selector, text);
    const field = app.layout(selector)!;
    expect(field.clipped || field.hidden).toBe(false);
    expect(field.x).toBeGreaterThanOrEqual(0);
    expect(field.x + field.width).toBeLessThanOrEqual(width);
    expect(field.y).toBeGreaterThanOrEqual(0);
    expect(field.y + field.height).toBeLessThanOrEqual(height - keyboard);
  }
  await app.setKeyboardHeight(0);
  await app.scroll("id:app-devices-page", -1000);
  expect(app.texts("id:mobile-connection-welcome")).toEqual(["Welcome to"]);
  expect(app.layout("id:mobile-connection-logo")!.width).toBe(logo.width);
  expect(app.value(email)).toBe("user@example.invalid");
  await app.scroll("id:app-devices-page", 1000);
  expect(app.enabled("text:Sign in")).toBe(true);
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: a missing saved computer keeps the shell and can open Devices without onboarding", async () => {
  const saved = JSON.stringify({ welcomeSeen: true, mode: { kind: "remote", computerId: "offline", label: "Work laptop" } });
  const app = await open("./tests/mobile-failure.fixture.tsx", {
    platform: "android", width: 390, height: 844, reducedMotion: true, storage: { "mobile.connection.v1": saved },
  });
  const checkRecovery = () => {
    expect(app.shows("id:host-option-missing")).toBe(true);
    expect(app.shows("text:Work laptop")).toBe(true);
    expect(app.shows("id:startup-recovery")).toBe(false);
    expect(app.shows("id:mobile-onboarding-devices")).toBe(false);
    expect(app.shows("id:mobile-connection-welcome")).toBe(false);
    expect(app.shows("id:mobile-method-lan")).toBe(false);
    expect(app.shows("id:local-install-start")).toBe(false);
    expect(app.shows("id:app-composer-input")).toBe(true);
    expect(app.storage()["mobile.connection.v1"]).toBe(saved);
  };
  await app.waitFor("id:host-option-missing");
  await app.waitFor("text:Work laptop");
  await app.waitFor("text:Could not verify this computer. Check its pairing in Devices.");
  checkRecovery();
  await app.press("id:host-option-missing");
  await app.waitFor("id:app-devices-page");
  expect(app.shows("id:mobile-onboarding-devices")).toBe(false);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.storage()["mobile.connection.v1"]).toBe(saved);
  await app.scroll("id:app-devices-page", 2000);
  await app.press("id:mobile-devices-switch-local");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-error");
  expect(app.storage()["mobile.connection.v1"]).toBe(saved);
  await app.press("id:local-install-remote");
  await app.waitFor("id:app-devices-page");
  expect(app.storage()["mobile.connection.v1"]).toBe(saved);
});

test("phone: saved LAN addresses require a matching pairing link before connecting", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 360, height: 800, reducedMotion: true });
  await app.waitFor("id:mobile-method-lan");
  await app.press("id:mobile-method-lan");
  await app.waitFor("text:192.168.1.2:4000");
  expect(app.shows("id:mobile-lan-saved")).toBe(true);
  await app.press("id:mobile-lan-saved-lan");
  await app.waitFor("text:Change address");
  expect(app.shows("text:192.168.1.2:4000")).toBe(true);
  expect(app.shows("id:mobile-lan-target")).toBe(true);
  expect(app.accessibility("id:mobile-method-lan")?.selected).toBe(true);
  expect(app.shows("id:mobile-scan-submit")).toBe(false);
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:mobile-scan-submit");
  expect(app.shows("id:mobile-pair-input")).toBe(false);
  expect(app.shows("text:192.168.1.2:4000")).toBe(true);
  expect(app.accessibility("id:mobile-method-lan")?.selected).toBe(true);
  await app.press("id:mobile-pair-toggle");
  await app.type(
    "id:mobile-pair-input",
    `dnsh://pair?v=1&k=${"A".repeat(43)}&s=AA&a=192.168.1.3:4000`,
  );
  await app.press("id:mobile-pair-submit");
  await app.waitFor("text:The pairing link does not match the selected host and port.");
  await app.press("id:mobile-lan-change");
  await app.waitFor("id:mobile-lan-saved-lan");
  expect(app.shows("id:mobile-lan-target")).toBe(false);
  expect(app.shows("text:The pairing link does not match the selected host and port.")).toBe(false);
  expect(app.shows("id:chats")).toBe(false);
  expect(app.shows("id:app-composer-input")).toBe(false);
  expect(app.storage()["mobile.connection.v1"]).toBeUndefined();
});
