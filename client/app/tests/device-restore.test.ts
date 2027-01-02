import { type App, expect, open, test } from "nsh/test";

const fixture = "./device-restore.fixture.tsx";
const returnToApp = "id:onboarding-back-to-app";
const phone = { platform: "android", width: 390, height: 844, reducedMotion: true } as const;
const key = "mobile.connection.v1";
function launch(raw: string, installed = false) {
  return open(fixture, { ...phone, storage: { [key]: raw }, host: { params: { installed } } });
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
  await app.waitFor("id:host-option-computer-waiting >> text:Loading…");
  expect(app.shows("id:chat-open-drawer")).toBe(true);
  expect(app.shows("id:mobile-host-sheet")).toBe(true);
  expect(app.texts("id:device-calls")).toEqual(["calls:waiting"]);
  noWelcome(app);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.shows("id:app-composer-input")).toBe(true);
  await app.back();
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  await app.type("id:app-composer-input", "offline draft");
  await app.press("id:chat-open-drawer");
  await app.waitFor("id:app-nav-devices");
  expect(app.texts("id:device-calls")).toEqual(["calls:waiting,cancel"]);
});

test("the offline drawer restores only the selected computer’s cached conversations", async () => {
  for (const inventoryDevice of ["other", "waiting"]) {
    const app = await open(fixture, {
      ...phone,
      storage: { [key]: remote("waiting") },
      host: { params: { inventoryDevice } },
    });
    await app.waitFor("id:host-option-computer-waiting >> text:Loading…");
    await app.back();
    await app.press("id:chat-open-drawer");
    await app.waitFor("id:app-nav-devices");
    expect(app.shows("text:Cached conversation")).toBe(inventoryDevice === "waiting");
  }
});

test("a different live native runtime cannot enable sends after cancelling restore", async () => {
  const app = await open(fixture, {
    ...phone,
    clock: {},
    storage: { [key]: remote("waiting") },
    host: { params: { liveDevice: "other", inventoryDevice: "other" } },
  });
  await app.waitFor("id:host-option-computer-waiting >> text:Loading…");
  await app.back();
  await app.wait(3_500);
  expect(app.texts("id:device-status")).toEqual(["Offline"]);
  await app.press("id:chat-open-drawer");
  expect(app.shows("text:Cached conversation")).toBe(false);
  await app.press("id:app-nav-devices");
  await app.press("id:host-option-computer-other");
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  expect(app.texts("id:device-status")).toEqual(["Online"]);
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("other");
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
  await app.waitFor("id:host-option-computer-approval");
  expect(app.shows("id:startup-recovery")).toBe(false);
  noWelcome(app);
  expect(app.shows("text:approval PC")).toBe(true);
  expect(app.shows("text:Start in safe mode")).toBe(false);
  expect(app.storage()[key]).toBe(raw);
  await app.press("id:host-option-computer-approval");
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  noWelcome(app);
  expect(app.texts("id:device-calls")).toEqual(["calls:approval,approval"]);
});

test("Android: a saved device with a missing runtime waits for the install button", async () => {
  const app = await launch(JSON.stringify({ mode: { kind: "local" } }));
  await app.waitFor("id:onboarding-run-local");
  await app.press("id:onboarding-run-local");
  await app.waitFor("id:local-install-start");
  expect(app.texts("id:device-calls")).toEqual(["calls:"]);
  await app.press("id:local-install-start");
  await app.waitFor("id:app-composer-input");
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
});

test("a local device starts once even when the computer list is populated", async () => {
  const app = await launch(JSON.stringify({ mode: { kind: "local" } }), true);
  await app.waitFor("id:app-composer-input");
  noWelcome(app);
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
  expect(app.shows("id:device-foreground")).toBe(false);
});

test("small phone with large text keeps a full input line and the send button above the keyboard", async () => {
  const app = await open(fixture, {
    ...phone,
    width: 320,
    height: 568,
    fontScale: 1.4,
    safeArea: { top: 48, bottom: 24 },
    storage: { "fixture.preview": "1", [key]: JSON.stringify({ mode: { kind: "local" } }) },
    host: { params: { bundled: true, installed: true } },
  });
  const input = "id:app-composer-input";
  await app.waitFor("id:draft-choices");
  expect(app.layout("text:How can I help?")!.height).toBeLessThanOrEqual(32);
  const line = app.layout(input)!.height;
  await app.setKeyboardHeight(320);
  for (const text of ["hello", " long draft".repeat(20)]) {
    await app.type(input, text);
    const send = app.layout("id:app-composer-send")!;
    expect(send.y + send.height).toBeLessThanOrEqual(568 - 320);
    expect(app.layout(input)!.height).toBeGreaterThanOrEqual(line);
  }
});

for (const platform of ["android", "ios"] as const) {
  test(platform + ": chat keeps the composer above the keyboard on focus and reopen", async () => {
    const app = await open(fixture, {
      ...phone,
      platform,
      safeArea: { top: 48, bottom: 24 },
      storage: { [key]: JSON.stringify({ mode: { kind: "local" } }) },
      host: { params: { bundled: true, installed: true } },
    });
    const input = "id:app-composer-input";
    const surface = "id:app-composer-surface";
    await app.waitFor(input);
    await app.waitFor("id:draft-choices");
    const initial = app.layout(surface)!;
    expect(initial.y + initial.height).toBe(phone.height - 24 - 8);
    expect(app.shows("id:desktop-draft-bar")).toBe(false);
    expect(app.shows("id:welcome-logo")).toBe(false);
    expect(app.layout("id:welcome-heading")!.height).toBeLessThanOrEqual(36);
    await app.setKeyboardHeight(328);
    await app.type(input, "unsent");
    for (const height of [328, 0, 260]) {
      await app.setKeyboardHeight(height);
      const box = app.layout(surface)!;
      expect(box.clipped || box.hidden).toBe(false);
      expect(box.y + box.height).toBe(
        height ? phone.height - height - 8 : initial.y + initial.height,
      );
      expect(app.value(input)).toBe("unsent");
    }
  });

  test(platform + ": a local cold start shows progress in chat and keeps the draft", async () => {
    const app = await open(fixture, {
      ...phone,
      platform,
      width: 320,
      storage: { [key]: JSON.stringify({ mode: { kind: "local" } }) },
      host: { params: { bundled: true, installed: true, waitLocal: true } },
    });
    await app.waitFor("id:app-chat-empty");
    expect(app.texts("id:app-chat-empty").join(" ")).toContain("Loading DSH plugins");
    expect(app.shows("id:chat-open-drawer")).toBe(true);
    noWelcome(app);
    const input = "id:app-composer-input";
    await app.type(input, "unsent");
    await app.press("id:finish-local");
    await app.waitFor("id:draft-choices");
    expect(app.shows("id:app-starter-cards")).toBe(false);
    expect(app.shows("id:app-starter-tip")).toBe(false);
    expect(app.value(input)).toBe("unsent");
    expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
  });
}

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
    host: { params: { bundled: true, failOnce: true, waitLocal: true } },
  });
  await app.waitFor("id:startup-recovery");
  expect(app.texts().join(" ")).toContain("Check free storage on your phone");
  expect(app.shows("text:Switch device")).toBe(true);
  expect(app.storage()[key]).toBe(saved);
  expect(app.texts("id:device-calls")).toEqual(["calls:local"]);
  await app.press("text:Retry");
  await app.waitFor("id:app-chat-empty");
  expect(app.shows("id:startup-recovery")).toBe(false);
  await app.press("id:finish-local");
  await app.waitFor("id:draft-choices");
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
  const app = await launch(JSON.stringify({ mode: { kind: "local" } }), true);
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

test("iOS: a cold failure stays in the row through foregrounding and retries on tap", async () => {
  const app = await timed("recovery", "ios");
  const row = "id:host-option-computer-recovery";
  await app.waitFor(row);
  expect(app.texts(row).join(" ")).toContain("Tap to retry");
  expect(app.texts().join(" ").includes("private.invalid")).toBe(false);
  await app.setLifecycle("background");
  await app.wait(5_000);
  await app.setLifecycle("active");
  await app.wait(2_500);
  expect(app.texts("id:device-calls")).toEqual(["calls:recovery"]);
  await app.press(row);
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  expect(app.texts("id:device-calls")).toEqual(["calls:recovery,recovery"]);
  noWelcome(app);
});

test("opening device management stops retries and keeps the chosen computer", async () => {
  const app = await timed("offline");
  await app.waitFor("id:host-manage-devices");
  await app.press("id:host-manage-devices");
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

test("an active link loss retains the draft and shows progress in the conversation", async () => {
  const app = await timed("saved");
  const input = "id:app-composer-input";
  await app.waitFor(input);
  await app.type(input, "unsent");
  const composerY = app.layout(input)!.y;
  await app.press("id:drop-link");
  await app.wait(200);
  expect(app.count("id:remote-reconnecting")).toBe(1);
  const notice = app.layout("id:remote-reconnecting")!;
  const header = app.layout("id:chat-conversation-bar")!;
  expect(Math.abs(2 * notice.x + notice.width - phone.width) <= 1).toBe(true);
  expect(notice.height).toBe(30);
  expect(Math.abs(notice.y - header.y - header.height) <= 8).toBe(true);
  expect(app.layout(input)!.y).toBe(composerY);
  expect(app.shows("id:mobile-host-sheet")).toBe(false);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.value(input)).toBe("unsent");
  await app.setLifecycle("background");
  await app.wait(4_500);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved"]);
  await app.press("id:restore-link");
  await app.setLifecycle("active");
  await app.waitFor("id:remote-reconnecting", { state: "gone" });
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,saved"]);
  expect(app.value(input)).toBe("unsent");
});

test("a session approval failure immediately offers inline retry without auto-dialing", async () => {
  const app = await timed("saved", "ios");
  await app.waitFor("id:app-composer-input");
  await app.press("id:block-link");
  await app.wait(200);
  expect(app.shows("id:reconnect-retry")).toBe(true);
  expect(app.count("id:remote-reconnecting")).toBe(1);
  expect(app.shows("id:mobile-host-sheet")).toBe(false);
  await app.wait(5_000);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved"]);
  await app.press("id:restore-link");
  await app.press("id:reconnect-retry");
  await app.waitFor("id:remote-reconnecting", { state: "gone" });
  expect(app.shows("id:app-composer-input")).toBe(true);
});

test("opening the menu cancels a stalled reconnect and accepts a different computer", async () => {
  const app = await open(fixture, {
    ...phone,
    clock: {},
    storage: { [key]: remote("saved") },
    host: { params: { waitReconnect: true } },
  });
  await app.waitFor("id:app-composer-input");
  await app.press("id:drop-link");
  await app.wait(200);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved"]);
  await app.press("id:restore-link");
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,cancel"]);
  await app.press("id:host-option-computer-other");
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("other");
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,cancel,other"]);
});

test("cancelling a cold switch never redials or reopens the sheet", async () => {
  const app = await timed("waiting");
  await app.waitFor("id:mobile-host-sheet");
  await app.back();
  await app.wait(46_000);
  expect(app.shows("id:mobile-host-sheet")).toBe(false);
  expect(app.shows("id:app-composer-input")).toBe(true);
  expect(app.texts("id:device-calls")).toEqual(["calls:waiting,cancel"]);
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.press("id:host-option-computer-other");
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("other");
});

test("iOS: a switch timeout keeps the row actionable and the current computer saved", async () => {
  const app = await timed("waiting", "ios");
  const row = "id:host-option-computer-waiting";
  await app.waitFor(row);
  await app.wait(45_100);
  expect(app.texts(row).join(" ")).toContain("Connection timed out");
  expect(app.storage()[key]).toBe(remote("waiting"));
  await app.press(row);
  await app.waitFor(row + " >> text:Loading…");
  expect(app.texts("id:device-calls")).toEqual(["calls:waiting,cancel,waiting"]);
});

test("Android native remote recovery preview", async () => {
  const app = await open(fixture, {
    platform: "android",
    reducedMotion: true,
    storage: { [key]: remote("offline"), "fixture.preview": "1" },
  });
  await app.waitFor("id:host-option-computer-offline");
  expect(app.shows("id:device-calls")).toBe(false);
  expect(app.shows("id:startup-recovery")).toBe(false);
  expect(app.shows("id:app-composer-input")).toBe(true);
  await app.press("id:host-manage-devices");
  await app.waitFor("id:app-devices-page");
  await app.waitFor("text:Details", { state: "gone" });
  await app.press("id:compact-page-back");
  await app.waitFor("id:app-composer-input");
  expect(app.shows("id:mobile-host-sheet")).toBe(false);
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
  expect(app.shows("id:mobile-host-sheet")).toBe(true);
  expect(app.texts("id:host-option-computer-other").join(" ")).toContain("Tap to retry");
  await app.back();
  await app.wait(2_100);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,saved,other,saved"]);
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
});

test("Android: cancelling device switches preserves the remote draft and allows a retry", async () => {
  const app = await open(fixture, {
    ...phone,
    storage: { [key]: remote("saved") },
    host: { params: { installed: true, waitLocal: true } },
  });
  const input = "id:app-composer-input";
  await app.waitFor(input);
  await app.type(input, "keep this draft");
  for (const target of ["computer-waiting", "local"]) {
    await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-devices");
    const row = "id:host-option-" + target;
    await app.press(row);
    await app.waitFor(row + " >> text:Loading…");
    if (target === "local") await app.back();
    else await app.keyboard.press("escape");
    await app.waitFor("id:mobile-host-sheet", { state: "gone" });
    expect(app.value(input)).toBe("keep this draft");
    expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
  }
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,waiting,cancel,local,cancel"]);
});

test("Android: the sheet starts an installed engine and management confirms removal", async () => {
  const app = await open(fixture, {
    ...phone,
    storage: { [key]: remote("saved") },
    host: { params: { installed: true } },
  });
  await app.waitFor("id:app-composer-input");
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.press("id:host-option-local");
  await app.waitFor("id:mobile-host-sheet", { state: "gone" });
  expect(JSON.parse(app.storage()[key]!).mode.kind).toBe("local");
  expect(app.shows("id:mobile-local-install")).toBe(false);
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.press("id:host-manage-devices");
  await app.scroll("id:app-devices-page", 2000);
  await app.press("id:mobile-devices-switch-local");
  await app.waitFor("text:Installed · Running");
  await app.press("id:local-install-uninstall");
  await app.press("text:Cancel");
  await app.press("id:local-install-uninstall");
  await app.press("text:Confirm uninstall");
  await app.waitFor("id:local-install-start");
  expect(app.shows("id:local-install-uninstall")).toBe(false);
  expect(JSON.parse(app.storage()[key]!).mode).toBe(null);
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,local,uninstall"]);
});

test("iOS: uninstalling the stopped runtime preserves the remote connection and draft", async () => {
  const app = await open(fixture, {
    ...phone,
    platform: "ios",
    clock: {},
    host: { params: { bundled: true, installed: true } },
    storage: { [key]: remote("saved") },
  });
  const input = "id:app-composer-input";
  await app.waitFor(input);
  await app.type(input, "remote draft");
  await app.press("id:chat-open-drawer");
  await app.press("id:app-nav-devices");
  await app.press("id:host-manage-devices");
  await app.scroll("id:app-devices-page", 2000);
  await app.press("id:mobile-devices-switch-local");
  await app.waitFor("text:Installed · Stopped");
  await app.press("id:local-install-uninstall");
  await app.press("text:Confirm uninstall");
  await app.waitFor("text:Not installed");
  await app.wait(5_200);
  await app.press("id:compact-page-back");
  await app.waitFor(input);
  expect(app.value(input)).toBe("remote draft");
  expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
  expect(app.texts("id:device-calls")).toEqual(["calls:saved,uninstall"]);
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
