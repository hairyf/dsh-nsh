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
  const source = "\`![example](a.png)\` ![remote](https://example.org/b.png) [doc](notes.md) [pending](c.png";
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
  const app = await open("./app.tsx", { platform: "windows", width: 1280, height: 800, reducedMotion: true });
  await app.waitFor("id:app-composer-input");
  expect(app.shows("id:app-session-search")).toBe(false);
  await app.press("id:app-search-toggle");
  await app.waitFor("id:app-session-search");
  await app.press("id:app-search-close");
  await app.press("id:app-nav-devices");
  await app.waitFor("id:app-devices-page");
  await app.press("id:app-nav-schedules");
  await app.waitFor("id:app-schedules-page");
  expect(app.shows("id:app-nav-agents")).toBe(false);
  expect(app.shows("id:app-account-menu")).toBe(true);
  await app.press("id:app-nav-chats");
  await app.waitFor("id:app-composer-input");
  await app.type("id:app-composer-input", "draft only");
  expect(app.value("id:app-composer-input")).toBe("draft only");
});

for (const platform of ["windows", "android"] as const) test(`sidebar placement: ${platform}`, async () => {
  const app = await open("./tests/detail-panel.fixture.tsx", { platform, width: 500, height: 802, reducedMotion: true });
  await app.waitFor("id:chat-open-drawer");
  expect(app.count("id:chat-open-drawer")).toBe(1);
  const key = app.layout("id:chat-open-drawer")!;
  const pill = app.layout("id:chat-title-pill")!;
  expect(key.y + key.height <= pill.y).toBe(platform === "windows");
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-account-menu");
});

test("desktop: settings and chat share the same collapsible sidebar", async () => {
  const app = await open("./tests/detail-panel.fixture.tsx", { platform: "windows", width: 1280, height: 800, reducedMotion: true });
  await app.waitFor("id:app-account-menu");
  await app.press("id:app-account-menu");
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-sidebar-search");
  const expanded = app.layout("id:settings-sidebar")!.width;
  await app.press("id:desktop-fold");
  expect(app.layout("id:settings-sidebar")!.width).toBe(68);
  expect(app.shows("id:settings-sidebar-search")).toBe(false);
  await app.press("id:settings-nav-environment");
  await app.waitFor("id:app-environment-page");
  await app.press("id:settings-back-to-app");
  await app.waitFor("id:app-nav-settings");
  await app.press("id:app-nav-settings");
  expect(app.layout("id:settings-nav-display")!.width).toBe(42);
  await app.press("id:desktop-fold");
  await app.waitFor("id:settings-sidebar-search");
  expect(app.layout("id:settings-sidebar")!.width).toBe(expanded);
  await app.press("id:settings-back-to-app");
  await app.waitFor("id:app-account-menu");
});

test("desktop: settings switches left sidebar into settings navigation without bots", async () => {
  const app = await open("./app.tsx", { platform: "windows", width: 1280, height: 800, reducedMotion: true });
  await app.waitFor("id:app-composer-input");
  await app.press("id:app-account-menu");
  expect(app.shows("id:account-refresh")).toBe(false);
  expect(app.shows("id:app-nav-features")).toBe(false);
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-sidebar");
  expect(app.shows("id:settings-back-to-app")).toBe(true);
  expect(app.shows("id:settings-nav-display")).toBe(true);
  expect(app.texts().some((t) => t.includes("机器人") || t === "Bots")).toBe(false);
  expect(app.shows("id:settings-nav-language")).toBe(false);
  const entries = ["display", "personal", "providers", "mcp", "environment"];
  const positions = entries.map(id => app.layout(`id:settings-nav-${id}`)!.y);
  expect(positions.every((y,i) => !i || positions[i-1] < y)).toBe(true);
  for (const id of ["models", "system", "runtime", "agents", "plugins", "features", "devices", "schedules"]) expect(app.shows(`id:settings-nav-${id}`)).toBe(false);
  await app.waitFor("id:app-lang-en");
  await app.press("id:app-lang-en");
  await app.waitFor("text:Interface & chat");
  await app.press("id:app-lang-zh");
  await app.waitFor("text:界面与聊天");
  expect(app.shows("id:settings-segment-appearance")).toBe(false);
  for (const label of ["运行", "提供商", "连接器", "环境"]) expect(app.shows(`text:${label}`)).toBe(true);
  await app.press("id:settings-nav-personal");
  await app.waitFor("text:新会话默认权限");
  await app.press("id:settings-nav-mcp");
  await app.waitFor("text:连接器（MCP）");
  await app.press("id:settings-nav-environment");
  await app.waitFor("id:app-environment-page");
  expect(app.shows("id:agent-controls")).toBe(false);
  expect(app.shows("text:运行诊断")).toBe(true);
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
  const app = await open("./app.tsx", { platform, width: 457, height: 802, reducedMotion: true });
  if (platform === "android") {
    await app.waitFor("id:onboarding-option-remote");
    expect(app.shows("id:app-composer-input")).toBe(false);
    return;
  }
  const input = "id:app-composer-input";
  await app.waitFor(input);
  expect(app.shows("id:desktop-title-drag")).toBe(platform === "windows");
  await app.type(input, "unsent");
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-account-menu");
  await app.press("id:app-account-menu");
  await app.press("id:app-nav-settings");
  await app.waitFor("id:settings-entry-display");
  expect(app.shows("id:settings-entry-files")).toBe(true);
  for (const id of ["features", "devices", "schedules"]) expect(app.shows(`id:settings-entry-${id}`)).toBe(false);
  await app.press("id:settings-entry-display");
  await app.waitFor("id:settings-segment-appearance");
  expect(app.shows("id:settings-segment-size")).toBe(true);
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
  await app.waitFor("id:app-schedules-page");
  await app.press("id:compact-page-back");
  await app.waitFor(input);
  expect(app.value(input)).toBe("unsent");
});

test("phone: disconnected launch starts on the chooser and pairing backs out to it", async () => {
  const app = await open("./app.tsx", { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:onboarding-option-remote");
  await app.press("id:onboarding-continue");
  await app.waitFor("id:app-devices-page");
  await app.press("id:onboarding-devices-back");
  await app.waitFor("id:onboarding-option-local");
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: local setup can switch to pairing without entering disconnected chat", async () => {
  const app = await open("./app.tsx", { platform: "android", width: 390, height: 844, reducedMotion: true });
  expect(app.shows("id:app-composer-input")).toBe(false);
  await app.waitFor("id:onboarding-option-remote");
  await app.press("id:onboarding-option-local");
  await app.press("id:onboarding-continue");
  await app.waitFor("id:mobile-local-install");
  expect(app.shows("id:local-install-start")).toBe(true);
  await app.press("id:local-install-remote");
  await app.waitFor("id:app-devices-page");
  expect(app.shows("id:mobile-pair-input")).toBe(true);
  expect(app.shows("id:mobile-pair-submit")).toBe(true);
  expect(app.shows("id:mobile-pair-paste")).toBe(true);
  expect(app.shows("id:mobile-pair-scan")).toBe(true);
  expect(app.shows("id:mobile-devices-switch-local")).toBe(true);
  expect(app.texts().some((t) => t === "Connect a phone" || t === "Enable pairing here")).toBe(false);
  await app.press("id:onboarding-devices-back");
  await app.waitFor("id:onboarding-option-local");
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: failed local start stays in setup with retry, back and pairing", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:onboarding-option-local");
  await app.press("id:onboarding-option-local");
  await app.press("id:onboarding-continue");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-error");
  expect(app.shows("id:startup-recovery")).toBe(false);
  await app.press("id:local-install-retry");
  await app.press("id:local-install-back");
  await app.waitFor("id:onboarding-option-remote");
  await app.press("id:onboarding-continue");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-error");
  await app.press("id:local-install-remote");
  await app.waitFor("id:mobile-pair-input");
  await app.press("id:mobile-devices-switch-local");
  await app.waitFor("id:local-install-start");
  await app.press("id:local-install-back");
  await app.waitFor("id:mobile-pair-input");
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("phone: Remote keeps provider choices available and server settings optional", async () => {
  const app = await open("./tests/mobile-failure.fixture.tsx", { platform: "android", width: 360, height: 800, reducedMotion: true });
  await app.waitFor("id:onboarding-continue");
  await app.press("id:onboarding-continue");
  await app.press("id:mobile-remote-toggle");
  await app.waitFor("id:devices-remote-email-input");
  expect(app.shows("id:devices-remote-server-input")).toBe(false);
  for (const id of ["GitHub", "知乎", "Google", "QQ", "DSBot"]) expect(app.shows(`id:devices-remote-oauth-${id}`)).toBe(true);
  await app.press("id:mobile-remote-edit-server");
  await app.waitFor("id:devices-remote-server-input");
});
