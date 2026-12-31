import { type App, expect, open, test } from "nsh/test";

const fixture = "./device-restore.fixture.tsx";
const returnToApp = "id:onboarding-back-to-app";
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

test("pending cold start opens the shell without exposing an unverified session", async () => {
  const app = await launch(remote("waiting"));
  await app.waitFor("text:Connecting…");
  expect(app.shows("id:chat-open-drawer")).toBe(true);
  expect(app.shows("id:remote-devices")).toBe(true);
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
  await app.waitFor("id:remote-retry");
  expect(app.shows("id:startup-recovery")).toBe(false);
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
  expect(app.shows("id:device-foreground")).toBe(false);
});

test("iOS: a bundled engine starts on demand, follows app lifecycle and restores on cold start", async () => {
  const options = { ...phone, platform: "ios", host: { params: { bundled: true } } } as const;
  const app = await open(fixture, {
    ...options,
    storage: { [key]: JSON.stringify({ welcomeSeen: true }) },
  });
  await app.waitFor("id:onboarding-run-local");
  await app.press("id:onboarding-run-local");
  await app.waitFor("id:local-install-start");
  expect(app.texts().join(" ")).toContain("unpacks the bundled runtime");
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  await app.press("id:local-install-remote");
  await app.waitFor("id:mobile-scan-submit");
  await app.setColorScheme("dark");
  await app.setViewport(320, 568);
  await app.press("id:onboarding-run-local");
  await app.press("id:local-install-start");
  await app.waitFor("id:app-composer-input");
  expect(JSON.parse(app.storage()[key]!).mode.kind).toBe("local");
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  expect(app.texts("id:device-foreground")).toEqual(["true,false,true"]);
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
  const restored = await open(fixture, { ...options, storage: app.storage() });
  await restored.waitFor("id:app-composer-input");
  noWelcome(restored);
  expect(restored.texts("id:device-calls")).toEqual(["calls:local"]);
});

test("iOS: a failed local restore waits for an explicit retry and never dials a paired computer", async () => {
  const saved = JSON.stringify({ mode: { kind: "local" } });
  const app = await open(fixture, {
    ...phone,
    platform: "ios",
    storage: { [key]: saved },
    host: { params: { bundled: true, failOnce: true } },
  });
  await app.waitFor("id:startup-recovery");
  expect(app.texts().join(" ")).toContain("Check free storage on your phone");
  expect(app.shows("text:Switch device")).toBe(true);
  expect(app.storage()[key]).toBe(saved);
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
  await app.press("text:Retry");
  await app.waitFor("id:app-composer-input");
  expect(app.texts("id:device-calls")).toEqual(["calls:local,local"]);
});

test("iOS: a remote-only build retains the saved phone until a computer connects", async () => {
  const saved = JSON.stringify({ mode: { kind: "local" } });
  const app = await open(fixture, { ...phone, platform: "ios", storage: { [key]: saved } });
  await app.waitFor("id:mobile-scan-submit");
  expect(app.texts().join(" ")).toContain("This build has no local runtime");
  expect(app.shows("id:onboarding-run-local")).toBe(false);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.shows("id:device-foreground")).toBe(false);
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  expect(app.storage()[key]).toBe(saved);
  await app.press("id:mobile-paired-toggle");
  await app.press("id:paired-computer-saved >> text:Connect");
  await app.waitFor("id:app-composer-input");
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.waitFor("id:host-reopen-onboarding");
  expect(app.shows("id:host-option-local")).toBe(false);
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
  expect(app.shows(returnToApp)).toBe(false);
  await app.keyboard.press("escape");
  expect(app.shows("id:mobile-onboarding-devices")).toBe(true);
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  expect(app.storage()[key]).toBe("{");
});

test("first phone launch lands on the welcome mark once and releases the device tabs", async () => {
  const options = {
    ...phone,
    reducedMotion: false,
    colorScheme: "light",
    safeArea: { top: 47, bottom: 34 },
  } as const;
  const app = await open(fixture, options);
  await app.waitFor("id:first-launch");
  expect(app.viewStyle("id:mobile-connection-logo")?.opacity).toBe(0);
  await app.waitUntil(() => app.count("id:first-launch") === 0, { timeout: 8000 });
  expect(app.viewStyle("id:mobile-connection-logo")?.opacity).toBe(1);
  await app.press("id:mobile-method-lan");
  await app.waitFor("id:mobile-pair-input");
  expect(app.accessibility("id:mobile-method-lan")?.selected).toBe(true);
  const restored = await open(fixture, { ...options, storage: app.storage() });
  await restored.waitFor("id:mobile-scan-submit");
  expect(restored.count("id:first-launch")).toBe(0);
});

test("first launch does not infer a device from account status or the most recent pairing", async () => {
  const app = await open(fixture, phone);
  await app.waitFor("id:mobile-onboarding-devices");
  expect(app.shows(returnToApp)).toBe(false);
  await app.keyboard.press("escape");
  expect(app.shows("id:mobile-onboarding-devices")).toBe(true);
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  expect(app.storage()[key]).toBeUndefined();
});

async function reopenGuide(app: App) {
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-nav-devices");
  await app.press("id:app-nav-devices");
  await app.waitFor("id:host-reopen-onboarding");
  await app.press("id:host-reopen-onboarding");
  await app.waitFor("id:mobile-onboarding-devices");
  expect(app.shows("id:app-composer-input")).toBe(false);
  expect(app.shows(returnToApp)).toBe(true);
}

for (const platform of ["android", "ios"] as const) {
  test(`${platform}: reopening setup and going back retains the live device and draft without reconnecting`, async () => {
    const app = await open(fixture, { ...phone, platform, storage: { [key]: remote("saved") } });
    const input = "id:app-composer-input";
    await app.waitFor(input);
    await app.type(input, "unsent");
    const saved = app.storage()[key];
    for (const action of ["button", "escape", ...(platform === "android" ? ["back"] : [])]) {
      await reopenGuide(app);
      expect(app.texts(returnToApp)).toEqual(["Back to app"]);
      if (action === "button") await app.press(returnToApp);
      else if (action === "back") await app.back();
      else await app.keyboard.press("escape");
      await app.waitFor(input);
      noWelcome(app);
      expect(app.value(input)).toBe("unsent");
      expect(app.texts("id:device-calls")).toEqual(["calls:saved"]);
      expect(app.storage()[key]).toBe(saved);
    }
  });
}

test("Android: setup closes child dialogs and local setup before returning to the app", async () => {
  const app = await launch(remote("saved"));
  await app.waitFor("id:app-composer-input");
  await reopenGuide(app);
  for (const action of ["escape", "back"]) {
    await app.press("id:onboarding-run-local");
    await app.waitFor("id:mobile-local-install");
    expect(app.shows(returnToApp)).toBe(false);
    if (action === "back") await app.back();
    else await app.keyboard.press("escape");
    await app.waitFor(returnToApp);
    expect(app.shows("id:app-composer-input")).toBe(false);
  }
  await app.press("id:mobile-paired-toggle");
  await app.press("id:paired-computer-other >> label:Remove");
  await app.waitFor("id:mobile-forget-confirm");
  await app.keyboard.press("escape");
  await app.waitFor("id:mobile-forget-confirm", { state: "gone" });
  expect(app.shows(returnToApp)).toBe(true);
  await app.back();
  await app.waitFor("id:app-composer-input");
  expect(app.texts("id:device-calls")).toEqual(["calls:saved"]);
});

test("Android: a running local device can return without installing or starting again", async () => {
  const app = await launch(JSON.stringify({ mode: { kind: "local" } }));
  await app.waitFor("id:app-composer-input");
  await reopenGuide(app);
  await app.setViewport(568, 320);
  expect(app.layout(returnToApp)?.clipped).toBe(false);
  await app.press(returnToApp);
  await app.waitFor("id:app-composer-input");
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
});

test("Android: setup returns to an existing conversation without a saved target and stops offering it after link loss", async () => {
  const app = await open("./conversation-bar.fixture.tsx", { ...phone, colorScheme: "dark" });
  await app.waitFor("id:chat-title-pill");
  const title = app.texts("id:chat-title-pill");
  await reopenGuide(app);
  await app.press("id:mobile-method-lan");
  await app.type("id:mobile-pair-input", "example.invalid");
  await app.keyboard.press("escape");
  await app.waitFor("id:chat-title-pill");
  expect(app.texts("id:chat-title-pill")).toEqual(title);
  expect(app.storage()[key]).toBeUndefined();
  await reopenGuide(app);
  expect(app.shows("id:mobile-scan-submit")).toBe(true);
  await app.press("text:Toggle link");
  expect(app.shows(returnToApp)).toBe(false);
  await app.keyboard.press("escape");
  expect(app.shows("id:mobile-onboarding-devices")).toBe(true);
  expect(app.shows("id:app-composer-input")).toBe(false);
});

function timed(id: string, platform: "ios" | "android" = "android") {
  return open(fixture, { ...phone, platform, clock: {}, colorScheme: platform === "ios" ? "dark" : "light", storage: { [key]: remote(id) } });
}

test("transient cold failure retries only the saved computer, pausing when backgrounded", async () => {
  const app = await timed("recovery", "ios");
  await app.waitFor("id:remote-retry");
  expect(app.shows("text:Error details")).toBe(false);
  expect(app.texts("id:remote-connection").join(" ").includes("private.invalid")).toBe(false);
  await app.setLifecycle("background");
  await app.wait(5_000);
  expect(app.texts("id:device-calls")).toEqual(["calls:recovery"]);
  await app.setLifecycle("active");
  await app.waitFor("id:app-composer-input");
  expect(app.texts("id:device-calls")).toEqual(["calls:recovery,recovery"]);
  expect(app.shows("id:remote-connection")).toBe(false);
  noWelcome(app);
});

test("opening device management stops retries; switching persists only the chosen computer", async () => {
  const app = await timed("offline");
  await app.waitFor("id:remote-retry");
  await app.press("id:remote-devices");
  await app.waitFor("id:app-devices-page");
  noWelcome(app);
  await app.wait(4_500);
  expect(app.texts("id:device-calls")).toEqual(["calls:offline"]);
  expect(app.storage()[key]).toBe(remote("offline"));
  await app.press("id:paired-computer-other >> text:Connect");
  await app.waitFor("id:app-composer-input");
  await app.wait(2_500);
  expect(app.texts("id:device-calls")).toEqual(["calls:offline,other"]);
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("other");
});

test("an active link loss retains the draft and delays the unobtrusive status until 1.5 seconds", async () => {
  const app = await timed("saved");
  const input = "id:app-composer-input";
  await app.waitFor(input);
  await app.type(input, "unsent");
  await app.press("id:drop-link");
  await app.wait(1_000);
  expect(app.shows("id:remote-reconnecting")).toBe(false);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.value(input)).toBe("unsent");
  await app.wait(600);
  expect(app.shows("text:Reconnecting…")).toBe(true);
  expect(app.shows("id:remote-connection")).toBe(false);
  await app.press("id:restore-link");
  await app.waitFor("id:remote-reconnecting", { state: "gone" });
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,saved"]);
  expect(app.value(input)).toBe("unsent");
});

test("a session approval failure immediately offers action without auto-dialing", async () => {
  const app = await timed("saved", "ios");
  await app.waitFor("id:app-composer-input");
  await app.press("id:block-link");
  await app.wait(200);
  expect(app.shows("id:remote-retry")).toBe(true);
  expect(app.shows("id:remote-devices")).toBe(true);
  await app.wait(5_000);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved"]);
  await app.press("id:restore-link");
  await app.press("id:remote-retry");
  await app.waitFor("id:remote-reconnecting", { state: "gone" });
  expect(app.shows("id:app-composer-input")).toBe(true);
});

test("device management can be closed and reopened without losing the original retry target", async () => {
  const app = await timed("offline");
  await app.waitFor("id:remote-retry");
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.waitFor("id:app-devices-page");
  await app.back();
  await app.waitFor("id:remote-connection");
  await app.wait(2_200);
  expect(app.texts("id:device-calls")).toEqual(["calls:offline,offline"]);
  await app.press("id:remote-devices");
  await app.waitFor("id:app-devices-page");
  await app.press("id:compact-page-back");
  await app.waitFor("id:remote-connection");
  await app.press("id:remote-retry");
  expect(app.texts("id:device-calls")).toEqual(["calls:offline,offline,offline"]);
  expect(app.storage()[key]).toBe(remote("offline"));
});

test("the pending shell stays actionable after resizing and hides sensitive connection diagnostics", async () => {
  const app = await timed("offline", "ios");
  await app.waitFor("id:remote-retry");
  for (const [width, height] of [[320, 568], [568, 320], [1024, 768]]) {
    await app.setViewport(width, height);
    for (const id of ["remote-retry", "remote-devices"]) {
      expect(app.layout("id:" + id)?.clipped).toBe(false);
      expect(app.layout("id:" + id)!.height).toBeGreaterThanOrEqual(44);
    }
    expect(app.shows("id:app-composer-input")).toBe(false);
    expect(app.texts("id:remote-connection").join(" ").includes("private.invalid")).toBe(false);
  }
});

// Native targets use their own window size, actual controls and clock.
test("Android native remote recovery preview", async () => {
  const app = await open(fixture, {
    platform: "android", reducedMotion: true,
    storage: { [key]: remote("offline"), "fixture.preview": "1" },
  });
  await app.waitFor("id:remote-retry");
  expect(app.shows("id:device-calls")).toBe(false);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.shows("id:app-composer-input")).toBe(false);
  await app.press("id:remote-devices");
  await app.waitFor("id:app-devices-page");
  await app.press("id:compact-page-back");
  await app.waitFor("id:remote-connection");
  expect(app.shows("id:remote-retry")).toBe(true);
});

test("a device sheet pauses retries, masks stale connection state and keeps native errors private", async () => {
  const app = await timed("saved");
  await app.waitFor("id:app-composer-input");
  await app.press("id:drop-link");
  await app.wait(200);
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.waitFor("id:host-option-computer-saved");
  expect(app.shows("text:Connected · Encrypted")).toBe(false);
  expect(app.texts("id:host-option-computer-saved").join(" ")).toContain("Offline");
  await app.wait(4_500);
  await app.press("id:host-option-computer-other");
  await app.waitFor("text:Could not reach the computer. Check the network and the connection service on your computer.");
  expect(app.shows("text:Network is unreachable")).toBe(false);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,other"]);
  await app.wait(2_100);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,other,saved"]);
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
});

test("Android: local setup from the sheet returns directly to the connected app; computer setup stays reachable", async () => {
  const app = await launch(remote("saved"));
  const input = "id:app-composer-input";
  const back = "id:compact-page-back";
  const manager = "id:app-devices-page";
  await app.waitFor(input);
  await app.type(input, "unsent on this computer");
  const saved = app.storage()[key];
  for (const exit of ["button", "system", "escape", "computer"]) {
    await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-devices");
    await app.waitFor("id:host-option-local");
    expect(app.count("id:host-reopen-onboarding")).toBe(1);
    await app.press("id:host-option-local");
    await app.waitFor("id:mobile-local-install");
    expect(app.count(back)).toBe(1);
    expect(app.texts(back)).toEqual(["Back to app"]);
    expect(app.layout(back)?.clipped).toBe(false);
    expect(app.layout(back)!.y + app.layout(back)!.height).toBeLessThanOrEqual(app.layout("id:local-install-title")!.y);
    expect(app.shows("id:host-reopen-onboarding")).toBe(false);
    expect(app.shows("text:Back to computer setup")).toBe(true);
    if (exit === "computer") {
      await app.press("id:local-install-remote");
      await app.waitFor(manager);
      expect(app.shows("id:host-reopen-onboarding")).toBe(false);
      for (const action of ["back", "header"]) {
        await app.scroll(manager, 2000);
        await app.press("id:mobile-devices-switch-local");
        await app.waitFor("id:mobile-local-install");
        if (action === "back") {
          await app.back();
          await app.waitFor(manager);
        } else await app.press(back);
      }
    } else if (exit === "button") await app.press(back);
    else if (exit === "system") await app.back();
    else await app.keyboard.press("escape");
    await app.waitFor(input);
    expect(app.shows(manager)).toBe(false);
    noWelcome(app);
    expect(app.value(input)).toBe("unsent on this computer");
    expect(app.storage()[key]).toBe(saved);
    expect(app.texts("id:device-calls")).toEqual(["calls:saved"]);
  }
});
