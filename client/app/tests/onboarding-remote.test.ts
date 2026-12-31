import { type App, expect, open, test } from "nsh/test";

const fixture = "./onboarding-remote.fixture.tsx";
const phone = (scenario: string) => open(fixture, { platform: "android", width: 320, height: 760,
  clock: {}, reducedMotion: true, storage: { scenario } });
const id = (key: string) => `id:devices-remote-${key}`;
const email = id("email-input"), password = id("password-input"), server = id("server-input");
const edit = "id:mobile-remote-edit-server";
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
