import { type App, expect, open, test } from "nsh/test";
import theme from "../../../theme.json";

const fixture = "./onboarding.fixture.tsx";

test("phone: ignore unrelated QR codes, preserve the permission prompt, and release on background", async () => {
  const app = await open(fixture, {
    platform: "android",
    width: 390,
    height: 844,
    reducedMotion: true,
  });
  const preview = "id:mobile-scan-preview";
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:mobile-scan-submit");
  await app.waitFor(preview);
  await app.setLifecycle("inactive");
  expect(app.shows(preview)).toBe(true);
  await app.setLifecycle("active");
  await app.nativeEvent(preview, "code", { value: "https://example.org/" });
  await app.waitFor("text:请扫描电脑「设备」页的配对码");
  expect(app.shows(preview)).toBe(true);
  await app.setLifecycle("background");
  await app.waitUntil(() => !app.count(preview));
  await app.setLifecycle("active");
  await app.press("id:mobile-scan-submit");
  await app.waitFor(preview);
  const value = "dnsh://pair?v=1&k=" + "A".repeat(43) + "&s=AA&a=192.168.1.2:4000";
  await app.nativeEvent(preview, "code", { value });
  await app.waitFor("text:配对失败。请检查电脑网络和配对链接是否过期。");
  expect(app.shows(preview)).toBe(false);
  expect(app.texts().join("").includes(value)).toBe(false);
});

test("phone: a relay-only code requests a token, clears rejected input and preserves approval", async () => {
  const app = await open(fixture, {
    platform: "android",
    width: 390,
    height: 844,
    reducedMotion: true,
  });
  const token = "id:mobile-relay-token";
  const submit = "id:mobile-relay-submit";
  const value = "dnsh://pair?v=1&k=" + "A".repeat(43) + "&s=AA&r=https%3A%2F%2Frelay.example";
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:mobile-scan-submit");
  await app.waitFor("id:mobile-scan-preview");
  await app.nativeEvent("id:mobile-scan-preview", "code", { value });
  await app.waitFor(token);
  expect(app.shows("text:https://relay.example")).toBe(true);
  await app.type(token, "wrong");
  await app.press(submit);
  await app.waitFor("text:中继访问令牌无效，请重试。");
  expect(app.value(token)).toBe("");
  await app.type(token, "accepted");
  await app.press(submit);
  await app.waitFor("id:paired-computer-laptop");
  expect(app.shows(token)).toBe(false);
  expect(app.texts().some((text) => text.includes("授权会话"))).toBe(true);
  expect(JSON.stringify(app.storage()).includes("accepted")).toBe(false);
});

test("phone: the scanner gets a full page, returns to the chooser and opens again", async () => {
  const app = await open(fixture, {
    platform: "android",
    width: 360,
    height: 740,
    reducedMotion: true,
  });
  for (const scheme of ["light", "dark"] as const) {
    await app.setColorScheme(scheme);
    await app.waitFor("id:mobile-scan-submit");
    await app.press("id:mobile-scan-submit");
    await app.waitFor("id:mobile-scan-guide");
    const preview = app.layout("id:mobile-scan-preview")!;
    expect(preview.width).toBe(360);
    expect(preview.height).toBe(740);
    const guide = app.layout("id:mobile-scan-guide")!;
    expect(Math.abs(guide.width - guide.height)).toBeLessThan(1);
    expect(Math.abs(guide.x + guide.width / 2 - 180)).toBeLessThan(1);
    const back = "id:mobile-scan-cancel";
    expect(app.layout(back)?.width).toBe(36);
    expect(app.layout(back)?.height).toBe(36);
    expect(app.accessibility(back)?.label).toBe("返回");
    await app.press(back);
    await app.waitUntil(() => !app.count("id:mobile-scan-preview"));
    expect(app.shows("id:mobile-method-scan")).toBe(true);
  }
});

test("first launch settles on the welcome logo and releases both actions", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1080,
    height: 760,
    reducedMotion: false,
  });
  await app.waitFor("id:first-launch");
  expect(app.viewStyle("id:onboarding-logo")?.opacity).toBe(0);
  await app.setViewport(1200, 760);
  const target = app.layout("id:onboarding-logo")!;
  await app.waitUntil(
    () => {
      const mark = app.layout("id:launch-mark");
      return !!mark && Math.abs(mark.x + mark.width / 2 - target.x - target.width / 2) < 25;
    },
    { timeout: 6500 },
  );
  await app.waitUntil(() => app.count("id:first-launch") === 0, { timeout: 8000 });
  expect(app.viewStyle("id:onboarding-logo")?.opacity).toBe(1);
  const logo = app.layout("id:onboarding-logo")!,
    title = app.layout("id:onboarding-title")!;
  expect(logo.x).toBeGreaterThan(title.x + title.width);
  const login = app.layout("id:onboarding-login")!,
    other = app.layout("id:onboarding-other-providers")!;
  expect(Math.abs(login.x + login.width / 2 - other.x - other.width / 2)).toBeLessThan(1);
  await app.press("id:onboarding-other-providers");
  await app.waitFor("id:provider-search");
  await app.press("id:onboarding-providers-back");
  await app.press("id:onboarding-login");
  await app.waitFor("id:account-dialog");
});

test("a tap dismisses the first launch on a phone", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 375,
    height: 812,
    reducedMotion: false,
  });
  await app.waitFor("id:first-launch");
  await app.press("id:first-launch");
  expect(app.count("id:first-launch")).toBe(0);
  await app.press("id:onboarding-run-local");
  await app.waitFor("id:mobile-local-install");
});

test("a returning user goes straight to setup in a narrow window", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 480,
    height: 720,
    reducedMotion: false,
    storage: { "app.firstLaunch.seen": "1" },
  });
  await app.waitFor("id:onboarding-login");
  expect(app.count("id:first-launch")).toBe(0);
  const logo = app.layout("id:onboarding-logo")!;
  expect(logo.x + logo.width).toBeLessThanOrEqual(480);
});

test("desktop launch waits for late setup and supports repeated replay and skip", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 480,
    height: 720,
    colorScheme: "dark",
    reducedMotion: false,
    clock: {},
    storage: { "fixture.slowStart": "1" },
  });
  await app.waitFor("id:chats");
  await app.waitFor("id:first-launch");
  await app.waitUntil(() => app.count("id:onboarding-logo") === 1, { timeout: 6000 });
  expect(app.count("id:first-launch")).toBe(1);
  expect(app.viewStyle("id:onboarding-logo")?.opacity).toBe(0);
  await app.waitFor("id:first-launch", { state: "gone", timeout: 8000 });
  for (let replay = 0; replay < 2; replay++) {
    await app.keyboard.press("mod+shift+l");
    await app.press("id:first-launch");
    expect(app.viewStyle("id:onboarding-logo")?.opacity).toBe(1);
  }
  expect(app.storage()["app.firstLaunch.seen"]).toBe("1");
});

test("phone: the local link opens setup, account login and provider cancellation", async () => {
  const app = await open(fixture, { platform: "android", width: 360, height: 740, reducedMotion: true });
  await app.waitFor("id:mobile-scan-submit");
  expect(app.count("id:first-launch")).toBe(0);
  await app.waitFor("text:在手机上运行");
  await app.press("id:onboarding-run-local");
  await app.waitFor("id:mobile-local-install");
  for (const scheme of ["dark", "light"] as const) {
    await app.setColorScheme(scheme);
    expect(app.viewStyle("id:mobile-local-install")?.backgroundColor).toBe(`${theme.cssVars[scheme].background}ff`);
  }
  expect(app.count("id:local-install-remote")).toBe(1);
  expect(app.shows("id:local-install-back")).toBe(false);
  await app.press("id:local-install-remote");
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:onboarding-run-local");
  await app.press("id:local-install-start");
  await app.waitFor("text:选择其他提供商");
  const whale = app.layout("id:onboarding-whale")!;
  const back = app.layout("id:onboarding-switch-device")!;
  expect(Math.abs(whale.x + whale.width / 2 - 180)).toBeLessThanOrEqual(1);
  expect(back.y + back.height).toBeLessThanOrEqual(whale.y);
  expect(app.layout("id:onboarding-title")!.height).toBeLessThan(60);
  const login = app.layout("id:onboarding-login")!;
  const providers = app.layout("id:onboarding-other-providers")!;
  expect(Math.abs(login.x - app.layout("id:onboarding-title")!.x)).toBeLessThanOrEqual(1);
  expect(providers.x).toBeGreaterThan(login.x + login.width);
  expect(
    Math.abs(providers.y + providers.height / 2 - login.y - login.height / 2),
  ).toBeLessThanOrEqual(1);
  expect(providers.x + providers.width).toBeLessThanOrEqual(360 - login.x);
  await app.press("id:onboarding-switch-device");
  await app.waitFor("id:mobile-scan-submit");
  await app.press("id:onboarding-run-local");
  expect(app.shows("id:mobile-local-install")).toBe(false);
  await app.waitFor("id:onboarding-other-providers");
  await app.press("id:onboarding-other-providers");
  await app.waitFor("id:provider-search");
  await app.press("id:onboarding-providers-back");
  expect(app.shows("id:chats")).toBe(false);
  await app.press("id:onboarding-login");
  await app.waitFor("id:account-dialog");
  await app.press("text:刷新状态");
  await app.waitFor("text:暂时无法获取模型，请重试。");
  expect(app.shows("id:chats")).toBe(false);
  await app.press("id:onboarding-login");
  await app.waitFor("id:chats");
});

test("phone: large provider actions wrap on a narrow screen and stay left aligned", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 320,
    height: 900,
    fontScale: 1.4,
    reducedMotion: true,
    host: { params: { lang: "en" } },
  });
  await app.waitFor("id:onboarding-run-local");
  await app.press("id:onboarding-run-local");
  await app.press("id:local-install-start");
  await app.waitFor("id:onboarding-login");
  const login = app.layout("id:onboarding-login")!;
  const providers = app.layout("id:onboarding-other-providers")!;
  expect(providers.y).toBeGreaterThanOrEqual(login.y + login.height);
  expect(providers.x).toBe(login.x);
  expect(providers.clipped || login.clipped).toBe(false);
});

test("desktop can finish with another provider", async () => {
  const app = await open(fixture, { platform: "windows", width: 900, height: 960, reducedMotion: true });
  await app.waitFor("id:onboarding-other-providers");
  await app.press("id:onboarding-other-providers");
  await app.waitFor("id:provider-gateway");
  await app.press("id:provider-gateway");
  await app.type("id:provider-key", "test-only");
  await app.press("id:key-save");
  await app.waitFor("id:chats");
});

test("phone: connection tabs stay on one page and Remote can open manual pairing without local login", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true, storage: { "fixture.paired": "true" } });
  await app.waitFor("id:mobile-paired-toggle");
  for (const [method, panel] of [["lan", "mobile-pair-input"], ["ssh", "mobile-ssh-form"], ["remote", "mobile-remote-pair"]]) {
    const tab = `id:mobile-method-${method}`;
    await app.press(tab);
    await app.waitFor(`id:${panel}`);
    expect(app.accessibility(tab)?.selected).toBe(true);
    expect(app.count("id:mobile-onboarding-devices")).toBe(1);
    expect(app.count("id:app-devices-page")).toBe(1);
    expect(app.shows("id:mobile-scan-submit")).toBe(false);
    expect(app.shows("id:mobile-pair-input")).toBe(method === "lan");
    expect(app.shows("id:mobile-ssh-form")).toBe(method === "ssh");
    expect(app.shows("id:devices-ssh-card")).toBe(false);
    expect(app.shows("id:onboarding-login")).toBe(false);
  }
  expect(app.shows("id:mobile-remote-signed-in")).toBe(true);
  expect(app.shows("id:devices-remote-account-name")).toBe(true);
  expect(app.shows("id:devices-remote-account-card")).toBe(false);
  expect(app.shows("id:devices-remote-refresh")).toBe(true);
  expect(app.shows("id:devices-remote-logout")).toBe(true);
  expect(app.shows("id:mobile-remote-form")).toBe(false);
  expect(app.shows("id:devices-remote-email-input")).toBe(false);
  expect(app.shows("id:mobile-remote-toggle")).toBe(false);
  expect(app.shows("id:mobile-paired-toggle")).toBe(true);
  expect(app.shows("id:mobile-paired-computers")).toBe(false);
  expect(app.shows("id:chats")).toBe(false);
  await app.press("id:mobile-remote-pair");
  await app.waitFor("id:mobile-pair-input");
  expect(app.accessibility("id:mobile-method-scan")?.selected).toBe(true);
  expect(app.shows("id:devices-remote-account-card")).toBe(false);
  expect(app.shows("id:onboarding-login")).toBe(false);
  await app.type(
    "id:mobile-pair-input",
    `dnsh://pair?v=1&k=${"A".repeat(43)}&s=AA&a=192.168.1.2:4000`,
  );
  await app.press("id:mobile-pair-submit");
  await app.waitFor("id:paired-computer-laptop");
  expect(app.shows("id:mobile-pair-input")).toBe(false);
  expect(app.texts().some(text => text.includes("授权会话"))).toBe(true);
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:mobile-pair-input");
  expect(app.value("id:mobile-pair-input")).toBe("");
  expect(app.shows("id:chats")).toBe(false);
});

test("phone: paired computers start collapsed and a matching LAN address reveals the saved computer", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true, storage: { "fixture.paired": "true" } });
  await app.waitFor("id:mobile-paired-toggle");
  expect(app.storage()["mobile.connection.v1"]).toBeUndefined();
  expect(app.shows("id:mobile-paired-computers")).toBe(false);
  await app.press("id:mobile-paired-toggle");
  await app.waitFor("id:paired-computer-laptop");
  await app.press("id:mobile-paired-toggle");
  expect(app.shows("id:mobile-paired-computers")).toBe(false);
  await app.press("id:mobile-method-lan");
  await app.type("id:mobile-pair-input", "192.168.1.2:4000");
  await app.press("id:mobile-pair-submit");
  await app.waitFor("id:paired-computer-laptop");
  expect(app.accessibility("id:mobile-method-lan")?.selected).toBe(true);
  expect(app.shows("id:mobile-lan-target")).toBe(true);
  expect(app.shows("id:mobile-pair-input")).toBe(true);
  expect(app.shows("id:chats")).toBe(false);
});

test("phone: manual pairing and LAN keep separate drafts and never share validation errors", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true });
  const field = "id:mobile-pair-input", submit = "id:mobile-pair-submit";
  const invalidPair = "text:请输入有效的配对链接", invalidLan = "text:请输入主机地址";
  await app.waitFor("id:mobile-pair-toggle");
  await app.press("id:mobile-pair-toggle");
  expect(app.shows("text:返回扫码")).toBe(true);
  expect(app.shows("id:mobile-scan-submit")).toBe(false);
  await app.type(field, "192.168.1.3:4000");
  await app.press(submit);
  await app.waitFor(invalidPair);
  await app.press("id:mobile-pair-toggle");
  expect(app.shows(invalidPair)).toBe(false);
  expect(app.shows(field)).toBe(false);
  await app.press("id:mobile-method-lan");
  expect(app.value(field)).toBe("");
  expect(app.enabled(submit)).toBe(false);
  await app.type(field, "laptop:65536");
  await app.press(submit);
  await app.waitFor(invalidLan);
  await app.press("id:mobile-method-scan");
  expect(app.shows(invalidLan)).toBe(false);
  await app.press("id:mobile-pair-toggle");
  expect(app.value(field)).toBe("192.168.1.3:4000");
  expect(app.shows(invalidPair)).toBe(false);
  await app.press("id:mobile-method-lan");
  expect(app.value(field)).toBe("laptop:65536");
  expect(app.shows(invalidLan)).toBe(false);
  await app.clear(field);
  await app.type(field, "laptop:4000");
  await app.press(submit);
  await app.waitFor("id:mobile-lan-target");
  expect(app.shows("text:laptop:4000")).toBe(true);
  expect(app.accessibility("id:mobile-method-lan")?.selected).toBe(true);
  expect(app.shows("text:配对并连接")).toBe(true);
  await app.press("id:mobile-lan-change");
  expect(app.value(field)).toBe("laptop:4000");
  expect(app.shows("id:mobile-lan-saved-host-0")).toBe(true);
  expect(app.shows("id:chats")).toBe(false);
  expect(app.storage()["mobile.connection.v1"]).toBeUndefined();
});

test("phone: a pairing secret stays in its own draft, never a LAN target, error message or persistent storage", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true });
  const field = "id:mobile-pair-input", toggle = "id:mobile-pair-toggle", submit = "id:mobile-pair-submit";
  const secret = "b25seS1hLXRlc3Q";
  const link = `dnsh://pair?v=1&k=${"A".repeat(43)}&s=${secret}&a=192.168.1.2:4000`;
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.type(field, link);
  await app.press(toggle);
  expect(app.shows("id:mobile-scan-submit")).toBe(true);
  expect(app.texts().join("").includes(secret)).toBe(false);
  await app.press(toggle);
  expect(app.value(field)).toBe(link);
  await app.press(submit);
  await app.waitFor("text:配对失败。请检查电脑网络和配对链接是否过期。");
  expect(app.texts().filter(text => text !== link).join("").includes(secret)).toBe(false);
  await app.press("id:mobile-method-lan");
  expect(app.value(field)).toBe("");
  await app.type(field, "192.168.1.3:4000");
  await app.press(submit);
  await app.waitFor("id:mobile-lan-target");
  expect(app.value(field)).toBe("");
  await app.type(field, "target-draft");
  await app.press(toggle);
  await app.press(toggle);
  expect(app.value(field)).toBe("target-draft");
  await app.press("id:mobile-lan-change");
  await app.clear(field);
  await app.type(field, "192.168.1.4:4000");
  await app.press(submit);
  await app.waitFor("id:mobile-lan-target");
  expect(app.value(field)).toBe("");
  await app.press("id:mobile-method-scan");
  await app.press(toggle);
  expect(app.value(field)).toBe(link);
  expect(JSON.stringify(app.storage()).includes(secret)).toBe(false);
  expect(app.shows("id:chats")).toBe(false);
});

test("phone: the header, tabs and form origin stay put across methods, manual pairing and saved SSH hosts", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, safeArea: { top: 28, bottom: 12 }, reducedMotion: true });
  await app.waitFor("id:mobile-scan-submit");
  const anchors = ["mobile-method-tabs", "mobile-connection-form", "mobile-connection-welcome", "mobile-connection-logo",
    "mobile-connection-title", "mobile-connection-description"];
  const origin = anchors.map(id => app.layout(`id:${id}`)!);
  const [tabs, form] = origin;
  expect(form.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
  expect(Math.abs(form.x - tabs.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(form.width - tabs.width)).toBeLessThanOrEqual(1);
  const check = async (panel: string) => {
    await app.waitFor(`id:${panel}`);
    for (const [i, id] of anchors.entries()) {
      const box = app.layout(`id:${id}`)!;
      expect(box.hidden).toBe(false);
      expect(Math.abs(box.y - origin[i].y)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.x - origin[i].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width - origin[i].width)).toBeLessThanOrEqual(1);
    }
    const first = app.layout(`id:${panel}`)!;
    expect(Math.abs(first.x - form.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(first.width - form.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(first.y - form.y)).toBeLessThanOrEqual(1);
  };
  await check("mobile-scan-submit");
  await app.press("id:mobile-pair-toggle");
  await check("mobile-pair-card");
  expect(app.shows("id:mobile-pair-input")).toBe(true);
  await app.press("id:mobile-pair-toggle");
  await check("mobile-scan-submit");
  await app.press("id:mobile-method-remote");
  await check("mobile-remote-signed-in");
  expect(app.accessibility("id:mobile-method-remote")?.selected).toBe(true);
  await app.press("id:mobile-method-lan");
  await check("mobile-pair-card");
  expect(app.accessibility("id:mobile-method-lan")?.selected).toBe(true);
  expect(app.accessibility("id:mobile-method-remote")?.selected).toBe(false);
  expect(app.shows("id:mobile-remote-signed-in")).toBe(false);
  expect(app.shows("id:mobile-pair-input")).toBe(true);
  await app.press("id:mobile-method-ssh");
  await check("mobile-ssh-form");
  await app.type("id:devices-ssh-address", "work.example.invalid");
  await app.type("id:devices-ssh-user", "tester");
  await app.type("id:devices-ssh-name", "Work");
  await app.press("id:mobile-ssh-save");
  await check("mobile-ssh-list");
  expect(app.shows("text:Work")).toBe(true);
  expect(app.shows("id:devices-ssh-add")).toBe(true);
  await app.press("id:mobile-method-scan");
  await check("mobile-scan-submit");
  await app.press("id:mobile-method-ssh");
  await check("mobile-ssh-list");
});

function checkScanLayout(app: App, width: number, height: number, top: number, bottom: number) {
  const frame = (id: string) => {
    const box = app.layout(`id:${id}`)!;
    expect(box.hidden || box.clipped).toBe(false);
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(top);
    expect(box.y + box.height).toBeLessThanOrEqual(height - bottom);
    return box;
  };
  const content = frame("mobile-onboarding-content"), tabs = frame("mobile-method-tabs");
  const welcome = frame("mobile-connection-welcome"), logo = frame("mobile-connection-logo");
  const title = frame("mobile-connection-title"), description = frame("mobile-connection-description");
  expect(app.texts("id:mobile-connection-welcome")).toEqual(["欢迎使用"]);
  expect(app.texts("id:mobile-connection-title")).toEqual(["DSH NSH"]);
  expect(app.texts("id:mobile-connection-description")).toEqual(["请选择与远端设备相同的登录方式"]);
  expect(app.spanStyle("text:DSH NSH").fontWeight).toBe(500);
  for (const [text, box] of [["欢迎使用", welcome], ["DSH NSH", title]] as const) {
    const style = app.spanStyle(`text:${text}`);
    expect(style.fontSize).toBeGreaterThan(app.spanStyle("text:请选择与远端设备相同的登录方式").fontSize);
    expect(box.height).toBeLessThanOrEqual((style.lineHeight ?? style.fontSize * 1.5) + 1);
  }
  expect(logo.width).toBe(height === 568 ? 36 : 40);
  expect(logo.height).toBe(logo.width);
  expect(welcome.x + welcome.width).toBeLessThanOrEqual(logo.x);
  expect(logo.x + logo.width).toBeLessThanOrEqual(content.x + content.width);
  expect(Math.abs(welcome.y + welcome.height / 2 - logo.y - logo.height / 2)).toBeLessThanOrEqual(2);
  expect(Math.max(welcome.y + welcome.height, logo.y + logo.height)).toBeLessThanOrEqual(title.y);
  expect(title.y + title.height).toBeLessThanOrEqual(description.y);
  expect(description.y + description.height).toBeLessThanOrEqual(tabs.y);
  let right = tabs.x;
  for (const [method, label] of [["scan", "扫码"], ["remote", "远程"], ["lan", "局域网"], ["ssh", "SSH"]]) {
    expect(app.texts(`id:mobile-method-${method}`)).toEqual([label]);
    const tab = frame(`mobile-method-${method}`);
    expect(tab.x).toBeGreaterThanOrEqual(right - 1);
    right = tab.x + tab.width;
  }
  expect(right).toBeLessThanOrEqual(tabs.x + tabs.width + 1);
  const scan = frame("mobile-scan-submit"), toggle = frame("mobile-pair-toggle"), local = frame("onboarding-run-local");
  expect(tabs.y + tabs.height).toBeLessThanOrEqual(scan.y);
  expect(scan.y + scan.height).toBeLessThanOrEqual(toggle.y);
  expect(toggle.y + toggle.height).toBeLessThanOrEqual(local.y);
  for (const box of [welcome, title, description, tabs, scan, toggle]) {
    expect(Math.abs(box.x - content.x)).toBeLessThanOrEqual(1);
  }
  for (const box of [tabs, scan, toggle]) expect(Math.abs(box.width - content.width)).toBeLessThanOrEqual(1);
  if (height === 844) {
    const available = height - top - bottom;
    expect(Math.abs((welcome.y - top) / available - 0.25)).toBeLessThanOrEqual(0.05);
    expect(Math.abs((scan.y - top) / available - 0.50)).toBeLessThanOrEqual(0.05);
  }
  expect(Math.abs(local.x + local.width / 2 - width / 2)).toBeLessThanOrEqual(2);
  expect(height - bottom - local.y - local.height).toBeLessThanOrEqual(24);
  expect(app.accessibility("id:mobile-method-scan")?.selected).toBe(true);
  expect(app.shows("id:mobile-pair-input")).toBe(false);
}

for (const [width, height] of [[390, 844], [320, 568]]) test(`phone: left-aligned two-line welcome and full-width actions in both themes at ${width}×${height}`, async () => {
  const safeArea = { top: 28, bottom: 12 };
  const app = await open(fixture, { platform: "android", width, height, safeArea, colorScheme: "light", reducedMotion: true });
  await app.waitFor("id:mobile-scan-submit");
  expect(app.shows("id:mobile-paired-toggle")).toBe(false);
  for (const scheme of ["light", "dark"] as const) {
    await app.setColorScheme(scheme);
    const palette = theme.cssVars[scheme];
    const background = `${palette.background}ff`;
    expect(app.viewStyle("id:mobile-onboarding-devices")?.backgroundColor).toBe(background);
    expect(app.viewStyle("id:app-devices-page")?.backgroundColor).toBe(background);
    expect(app.spanStyle("text:DSH NSH").color).toBe(`${palette.foreground}ff`);
    expect(app.spanStyle("text:欢迎使用").color).toBe(`${palette["muted-foreground"]}ff`);
    expect(app.spanStyle("text:请选择与远端设备相同的登录方式").color).toBe(`${palette["muted-foreground"]}ff`);
    checkScanLayout(app, width, height, safeArea.top, safeArea.bottom);
  }
});

test("phone: landscape keeps the small header and connection tabs above scrollable actions", async () => {
  const app = await open(fixture, { platform: "android", width: 320, height: 568, reducedMotion: true,
    safeArea: { left: 32, right: 12, bottom: 12 } });
  await app.waitFor("id:mobile-scan-submit");
  await app.setViewport(568, 320);
  expect(app.shows("id:mobile-connection-logo")).toBe(false);
  expect(app.shows("id:mobile-connection-welcome")).toBe(false);
  const tabs = app.layout("id:mobile-method-tabs")!;
  let bottom = 0;
  for (const id of ["mobile-connection-title", "mobile-connection-description", "mobile-method-tabs", "mobile-scan-submit"]) {
    const box = app.layout(`id:${id}`)!;
    expect(box.clipped || box.hidden).toBe(false);
    expect(box.x).toBeGreaterThanOrEqual(32);
    expect(box.x + box.width).toBeLessThanOrEqual(568 - 12);
    expect(Math.abs(box.x - tabs.x)).toBeLessThanOrEqual(1);
    expect(box.y).toBeGreaterThanOrEqual(bottom);
    bottom = box.y + box.height;
  }
  expect(bottom).toBeLessThanOrEqual(320 - 12);
  await app.scroll("id:app-devices-page", 1000);
  const local = app.layout("id:onboarding-run-local")!;
  expect(local.y + local.height).toBeLessThanOrEqual(320 - 12);
  expect(local.clipped || local.hidden).toBe(false);
  await app.press("id:onboarding-run-local");
  await app.waitFor("id:mobile-local-install");
});
