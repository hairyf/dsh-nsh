import { type App, expect, open, test } from "nsh/test";

const fixture = "./onboarding-remote.fixture.tsx";
const phone = (scenario: string) => open(fixture, { platform: "android", width: 320, height: 760,
  clock: {}, reducedMotion: true, storage: { scenario } });
const id = (key: string) => `id:devices-remote-${key}`;
const email = id("email-input"), password = id("password-input"), server = id("server-input");
const edit = "id:mobile-remote-edit-server";

test("Remote: a desktop publishing failure keeps the account directory usable", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 560,
    height: 780,
    clock: {},
    storage: { scenario: "gateway" },
  });
  await app.waitFor(id("error"));
  expect(app.shows("text:Offline")).toBe(true);
  expect(app.shows(id("host-computer"))).toBe(true);
  await app.press(id("refresh"));
  await app.waitFor("text:This computer is online");
  expect(app.shows("text:Online")).toBe(true);
  expect(app.shows(id("error"))).toBe(false);
});

test("Remote: a revoked host keeps the client directory and offers explicit sign-in", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 560,
    height: 780,
    clock: {},
    storage: { scenario: "revoked" },
  });
  const reason =
    "text:This computer was removed from your DSH Remote account. Sign out and sign back in to add it again.";
  await app.waitFor(reason);
  expect(app.layout(id("error"))!.y < app.layout(id("refresh"))!.y).toBe(true);
  await app.press(id("refresh"));
  await app.waitFor("text:Offline");
  expect(app.shows(reason)).toBe(true);
  await app.press(id("logout"));
  await app.waitFor("text:Sign in");
  expect(app.shows(reason)).toBe(false);
  await app.wait(200);
  expect(app.enabled("text:Sign in")).toBe(true);
  await app.press("text:Sign in");
  await app.waitFor(id("oauth-github"));
});

test("Remote: unconfirmed removal waits for refresh without resubmitting the deletion", async () => {
  const app = await phone("unconfirmed");
  await app.waitFor(id("delete-computer"));
  await app.press(id("delete-computer"));
  await app.press(id("delete-confirm"));
  expect(app.enabled(id("delete-computer"))).toBe(false);
  expect(app.enabled(id("refresh"))).toBe(false);
  await app.waitFor("text:Could not confirm the removal. Refresh the computer list to check.");
  expect(app.shows(id("host-computer"))).toBe(true);
  await app.press(id("refresh"));
  await app.waitFor("text:No other computers on this account.");
  expect(app.shows("text:deletes:1")).toBe(true);
  expect(app.shows(id("error"))).toBe(false);
});

for (const platform of ["windows", "android", "ios"] as const) {
  test(
    "Remote: approval and compatibility feedback stay inside the selected row on " + platform,
    async () => {
      const app = await open(fixture, {
        platform,
        width: 320,
        height: 860,
        clock: {},
        reducedMotion: true,
        storage: { scenario: "approval" },
        colorScheme: platform === "android" ? "dark" : "light",
      });
      const row = id("host-computer") + " >> text:";
      const other = id("host-other") + " >> text:";
      await app.waitFor(row + "Connect");
      await app.press(id("connect-computer"));
      await app.waitFor(row + "Connecting…");
      expect(app.enabled(id("action-computer"))).toBe(false);
      await app.waitFor(row + "Awaiting approval");
      expect(app.shows(row + "Retry")).toBe(true);
      expect(app.texts(id("host-computer")).join(" ").includes("allow session access")).toBe(true);
      expect(app.shows(other + "Connect")).toBe(true);
      await app.press(id("refresh"));
      await app.waitFor(row + "Offline");
      expect(app.texts(id("host-computer")).join(" ").includes("refresh the list")).toBe(true);
      expect(app.shows(id("action-computer"))).toBe(false);
      await app.press(id("refresh"));
      await app.waitFor(
        "text:Check that “Laptop” is still signed in to the same DSH Remote account, then refresh the list.",
      );
      expect(app.shows(other + "Retry")).toBe(false);
      await app.press(id("refresh"));
      await app.waitFor(row + "Retry");
      await app.press(id("action-computer"));
      await app.waitFor(row + "Connected");
      expect(app.shows(row + "Disconnect")).toBe(true);
      expect(app.shows(other + "Connected")).toBe(false);
      expect(app.layout(id("action-computer"))!.clipped).toBe(false);
      await app.press(id("action-computer"));
      await app.waitFor(row + "Connect");
      await app.press(id("connect-other"));
      await app.waitFor(other + "Link unavailable");
      expect(app.texts(id("host-other")).join(" ")).toContain("Third-party plugin access");
      expect(app.shows(other + "Retry")).toBe(true);
      expect(app.shows(row + "Online")).toBe(true);
    },
  );

  test("Remote: independent connect and confirmed delete targets on " + platform, async () => {
    const app = await open(fixture, {
      platform,
      width: 320,
      height: 850,
      clock: {},
      reducedMotion: true,
      storage: { scenario: "delete" },
      colorScheme: platform === "android" ? "dark" : "light",
    });
    await app.waitFor(id("delete-computer"));
    const title = app.layout(platform === "windows" ? "text:DSH Remote" : id("account-name"))!;
    const logout = app.layout(id("logout"))!;
    expect(logout.clipped).toBe(false);
    expect(logout.x >= title.x + title.width).toBe(true);
    expect(logout.y < title.y + title.height && title.y < logout.y + logout.height).toBe(true);
    if (platform === "windows") expect(app.shows("text:This computer is offline")).toBe(true);
    const row = app.layout(id("connect-computer"))!;
    const trash = app.layout(id("delete-computer"))!;
    expect(trash.clipped).toBe(false);
    expect(row.x + row.width <= trash.x).toBe(true);
    expect(app.shows(id("connect-offline"))).toBe(false);
    await app.press(id("delete-computer"));
    await app.waitFor(id("delete-cancel"));
    expect(app.shows("text:Linux · 1.2 · computer")).toBe(true);
    await app.press(id("delete-cancel"));
    expect(app.shows("text:deletes:0")).toBe(true);
    await app.press(id("delete-offline"));
    await app.waitFor("text:win32 · 1.2 · offline");
    await app.press(id("delete-confirm"));
    await app.waitFor("text:Could not delete this computer. Refresh the list and try again.");
    expect(app.shows(id("host-offline"))).toBe(true);
    await app.press(id("delete-offline"));
    await app.press(id("delete-confirm"));
    await app.waitFor("text:deletes:2");
    expect(app.shows(id("host-offline"))).toBe(false);
    expect(app.shows("text:member")).toBe(false);
    await app.press(id("connect-computer"));
    await app.waitFor("text:member");
  });

  test("Remote: provider brands and responsive sign-in on " + platform, async () => {
    const app = await open(fixture, {
      platform,
      width: 560,
      height: 1050,
      clock: {},
      reducedMotion: true,
      storage: { scenario: "brands" },
      colorScheme: "light",
    });
    if (platform === "windows") await app.press("text:Sign in");
    await app.waitFor(id("oauth-dsbot"));
    for (const width of [560, 320, 970]) {
      await app.setViewport(width, 1050);
      await app.setColorScheme(width === 320 ? "dark" : "light");
      const buttons = ["github", "google", "zhihu", "qq", "dsbot"].map((key) =>
        app.layout(id("oauth-" + key))!,
      );
      expect(buttons.every((b) => !b.clipped)).toBe(true);
      expect(buttons[0].y === buttons[1].y).toBe(platform === "windows" && width > 320);
      expect(buttons[4].width).toBe(app.layout(id("password-submit"))!.width);
      for (const key of ["zhihu", "qq", "dsbot"])
        expect(app.texts(id("oauth-" + key)).length).toBe(1);
    }
    await app.press(id("oauth-github"));
    await app.waitFor(id("oauth-cancel"));
    await app.press(id("oauth-cancel"));
    await app.waitFor(id("oauth-dsbot"));
  });
}

async function credentials(app: App) {
  await app.type(email, "demo@example.invalid");
  await app.type(password, "test-only");
}

test("Remote: an online NSH computer can be selected until the directory reports it offline", async () => {
  const app = await phone("connect");
  await app.waitFor(id("connect-computer"));
  await app.press(id("connect-computer"));
  await app.waitFor("text:member");
  await app.press(id("refresh"));
  await app.waitFor("text:Offline");
  expect(app.shows(id("connect-computer"))).toBe(false);
});

test("Remote: password supersedes discovery, code retries do not repeat login and logout clears the directory", async () => {
  const app = await phone("race");
  await app.waitFor("text:poll in flight");
  await credentials(app);
  await app.press("label:Show password");
  expect(app.shows("label:Hide password")).toBe(true);
  await app.press(id("password-submit"));
  await app.waitFor(id("2fa-input"));
  expect(app.layout(id("2fa-input"))!.height).toBe(44);
  await app.wait(700);
  expect(app.shows(email)).toBe(false);
  await app.type(id("2fa-input"), "000000");
  await app.press(id("2fa-submit"));
  await app.waitFor("text:Invalid code. Try again.");
  expect(app.enabled(id("2fa-submit"))).toBe(false);
  await app.type(id("2fa-input"), "123456\n");
  await app.waitFor(id("host-computer"));
  expect(app.shows("text:Online")).toBe(true);
  expect(app.shows("text:or")).toBe(false);
  expect(app.shows("text:discovery:1 login:1")).toBe(true);
  expect(app.shows("id:devices-remote-account-card")).toBe(false);
  expect(app.shows(id("status"))).toBe(false);
  await app.press(id("refresh"));
  await app.waitFor("text:Offline");
  await app.press(id("logout"));
  await app.waitFor(email);
  expect(app.shows(id("host-computer"))).toBe(false);
  expect(app.value(email)).toBe("");
  expect(app.shows("label:Show password")).toBe(true);
  expect(app.shows("text:discovery:2 login:1")).toBe(true);
});

test("Remote: cancelling a server edit discards secrets, applying a new server wins over an old status result", async () => {
  const app = await phone("race");
  await app.waitFor("text:poll in flight");
  await credentials(app);
  await app.press(edit);
  expect(app.value(server)).toBe("https://saved.invalid");
  expect(app.layout(server)!.height).toBe(44);
  await app.type(server, "/path");
  await app.press(edit);
  expect(app.value(email)).toBe("");
  expect(app.enabled(id("password-submit"))).toBe(false);
  await app.press(edit);
  expect(app.value(server)).toBe("https://saved.invalid");
  await app.clear(server);
  await app.type(server, "https://new.invalid");
  await app.press(id("server-apply"));
  await app.waitFor(id("oauth-custom"));
  await app.wait(700);
  expect(app.shows("text:https://new.invalid")).toBe(true);
  expect(app.shows(id("oauth-github"))).toBe(false);
  expect(app.shows("text:discovery:1 login:0")).toBe(true);
});

test("Remote: status and provider errors recover independently without exposing bridge diagnostics", async () => {
  const app = await phone("failure");
  await app.waitFor(id("retry"));
  expect(app.shows(email)).toBe(false);
  expect(app.texts().join(" ").includes("private-diagnostic")).toBe(false);
  await app.press(id("retry"));
  await app.waitFor(id("providers-retry"));
  expect(app.shows("text:https://saved.invalid")).toBe(true);
  await app.press(id("providers-retry"));
  await app.waitFor(id("oauth-github"));
  expect(app.shows(id("error"))).toBe(false);
  expect(app.shows("text:discovery:2 login:0")).toBe(true);
  await app.press(edit);
  await app.type(server, "/not-an-origin");
  await app.press(id("server-apply"));
  await app.waitFor("text:Enter a server origin. HTTP is only for local networks.");
  await app.press(edit);
  expect(app.shows(id("error"))).toBe(false);
  expect(app.shows(id("oauth-github"))).toBe(true);
});

test("Remote: OAuth opens once per request, supports browser retry and cancellation", async () => {
  const app = await phone("oauth");
  const url = "https://saved.invalid/authorize";
  await app.waitFor(id("oauth-github"));
  expect(app.count("text:or")).toBe(1);
  const width = app.layout(id("oauth-github"))!.width;
  expect(width).toBe(app.layout(id("password-submit"))!.width);
  for (const selector of [email, password]) {
    expect(app.layout(selector)!.height).toBe(44);
    expect(app.layout(selector)!.width).toBe(width);
  }
  expect(app.layout(id("oauth-custom"))!.y).toBeGreaterThan(app.layout(id("oauth-github"))!.y);
  await app.failOpenUrls(url);
  await app.press(id("oauth-github"));
  await app.waitFor("text:Could not open the browser.");
  await app.wait(1100);
  expect(app.openedUrls()).toEqual([url]);
  await app.press(id("oauth-copy"));
  await app.waitFor("text:Copy requested");
  expect(app.clipboard()).toBe(url);
  await app.press(id("oauth-reopen"));
  expect(app.openedUrls()).toEqual([url, url]);
  await app.press(id("oauth-cancel"));
  await app.waitFor(email);
  expect(app.shows(id("error"))).toBe(false);
  expect(app.shows(id("oauth-waiting"))).toBe(false);
  expect(app.shows("text:discovery:0 login:0")).toBe(true);
});

test("Remote: device management keeps its own disclosure and shares the challenge cancellation path", async () => {
  const app = await open(fixture, { platform: "windows", width: 640, height: 780, clock: {}, reducedMotion: true });
  await app.waitFor(id("server-badge"));
  expect(app.shows(email)).toBe(false);
  await app.press("text:Sign in");
  await app.waitFor(id("oauth-github"));
  await credentials(app);
  await app.press(id("password-submit"));
  await app.waitFor(id("2fa-input"));
  await app.press(id("2fa-cancel"));
  expect(app.value(email)).toBe("");
  await app.press("text:Collapse");
  expect(app.shows(email)).toBe(false);
  await app.press("text:Sign in");
  await app.waitFor(id("oauth-github"));
  expect(app.shows("text:discovery:1 login:1")).toBe(true);
});

function signedInBadge(app: App, label: string) {
  const badge = app.layout(id("status"))!;
  const title = app.layout("text:DSH Remote")!;
  const logout = app.layout(id("logout"))!;
  expect(logout.clipped).toBe(false);
  expect(logout.x >= title.x + title.width).toBe(true);
  expect(logout.y < badge.y).toBe(true);
  const text = app.layout(`${id("status")} >> text:${label}`)!;
  expect(badge.clipped).toBe(false);
  expect(badge.x).toBe(title.x);
  expect(badge.y).toBeGreaterThan(title.y + title.height);
  expect(badge.width).toBeLessThan(96);
  expect(text.x - badge.x).toBe(8);
  expect(badge.width - text.width).toBe(16);
  return badge.width;
}

for (const [locale, label] of [["zh-CN", "已登录"], ["en-US", "Signed in"]] as const) {
  test(`Remote: ${locale} signed-in badge stays compact under the title across widths and themes`, async () => {
    const app = await open(fixture, { platform: "windows", width: 712, height: 780, locale, colorScheme: "light",
      storage: { scenario: "signed-in" }, clock: {}, reducedMotion: true });
    await app.waitFor(id("status"));
    const width = signedInBadge(app, label);
    await app.setColorScheme("dark");
    for (const viewport of [372, 1024]) {
      await app.setViewport(viewport, 780);
      expect(signedInBadge(app, label)).toBe(width);
    }
    await app.press(id("logout"));
    await app.waitFor(id("server-badge"));
    expect(app.shows(id("optional-badge"))).toBe(true);
    expect(app.shows(id("status"))).toBe(false);
  });
}

for (const platform of ["android", "ios"] as const) {
  test(`Remote: ${platform} device management keeps the signed-in badge compact`, async () => {
    const app = await open("./device-restore.fixture.tsx", { platform, width: 390, height: 1000, reducedMotion: true,
      colorScheme: platform === "android" ? "dark" : "light", storage: { "mobile.connection.v1": JSON.stringify({ mode: { kind: "remote", computerId: "saved" } }) } });
    await app.waitFor("id:chat-open-drawer");
    await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-devices");
    await app.press("id:host-manage-devices");
    await app.waitFor(id("status"));
    signedInBadge(app, "Signed in");
  });
}
