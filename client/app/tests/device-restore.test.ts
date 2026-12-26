import { type App, expect, open, test } from "nsh/test";

const fixture = "./device-restore.fixture.tsx";
const phone = { platform: "android", width: 390, height: 844, reducedMotion: true } as const;
const key = "mobile.connection.v1";
function launch(raw: string) {
  return open(fixture, { ...phone, storage: { [key]: raw } });
}
function remote(computerId: string) {
  return JSON.stringify({ mode: { kind: "remote", computerId } });
}
function noWelcome(app: App) {
  for (const id of ["mobile-connection-welcome", "mobile-onboarding-devices", "onboarding-login", "account-dialog", "mobile-local-install"]) {
    expect(app.shows("id:" + id)).toBe(false);
  }
}

test("pending cold start stays on the remote loading page without asking for a device", async () => {
  const app = await launch(remote("waiting"));
  await app.waitFor("text:Connecting to remote device…");
  expect(app.texts("id:device-calls")).toEqual(["calls:waiting"]);
  noWelcome(app);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.shows("id:app-composer-input")).toBe(false);
});

test("cold start enters the saved host, not the first pairing, without confirmation or login", async () => {
  const app = await launch(remote("saved"));
  await app.waitFor("id:app-composer-input");
  noWelcome(app);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved"]);
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
});

test("approval failure retains the target and retries only that host", async () => {
  const raw = remote("approval");
  const app = await launch(raw);
  await app.waitFor("id:startup-recovery");
  noWelcome(app);
  expect(app.shows("text:approval PC")).toBe(true);
  expect(app.shows("text:Start in safe mode")).toBe(false);
  expect(app.storage()[key]).toBe(raw);
  await app.press("text:Retry");
  await app.waitFor("id:app-composer-input");
  noWelcome(app);
  expect(app.texts("id:device-calls")).toEqual(["calls:approval,approval"]);
});

test("a local device starts once even when the computer list is populated", async () => {
  const app = await launch(JSON.stringify({ mode: { kind: "local" } }));
  await app.waitFor("id:app-composer-input");
  noWelcome(app);
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
});

test("an unreadable device record retries storage instead of starting a local runtime", async () => {
  const app = await launch("{");
  await app.waitFor("text:Could not read the saved device");
  noWelcome(app);
  expect(app.shows("text:Run diagnostics")).toBe(false);
  await app.press("text:Retry");
  await app.waitFor("text:Could not read the saved device");
  await app.press("text:Switch device");
  await app.waitFor("id:mobile-onboarding-devices");
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  expect(app.storage()[key]).toBe("{");
});

test("first launch does not infer a device from account status or the most recent pairing", async () => {
  const app = await open(fixture, phone);
  await app.waitFor("id:mobile-onboarding-devices");
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  expect(app.storage()[key]).toBeUndefined();
});
