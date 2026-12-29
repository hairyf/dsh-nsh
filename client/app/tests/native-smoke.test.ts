import { expect, open, test } from "nsh/test";

const input = "id:app-composer-input";
const send = "id:app-composer-send";
const draft = "Unsent draft";
const key = "mobile.connection.v1";

for (const platform of ["linux", "macos", "windows", "android", "ios"] as const) {
  test(`${platform}: editing a draft and returning to it preserves the text`, async () => {
    const app = await open("./device-restore.fixture.tsx", {
      platform,
      storage: {
        "fixture.preview": "1",
        [key]: JSON.stringify({ mode: { kind: "remote", computerId: "saved" } }),
      },
    });
    await app.waitFor(input);
    expect(app.enabled(send)).toBe(false);
    await app.type(input, draft);
    await app.waitUntil(() => app.enabled(send));
    expect(app.value(input)).toBe(draft);

    if (platform === "android" || platform === "ios") {
      // A tap inside the chat scroll view dismisses the iOS keyboard and brings the header back.
      if (platform === "ios") await app.press("id:app-starter-tip");
      await app.waitFor("id:chat-open-drawer");
      await app.press("id:chat-open-drawer");
      await app.waitFor("id:app-nav-devices");
      await app.press("id:app-nav-devices");
      await app.waitFor("id:host-reopen-onboarding");
      await app.press("id:host-reopen-onboarding");
      await app.waitFor("id:mobile-onboarding-devices");
      await app.waitFor("id:onboarding-back-to-app");
      if (platform === "android") await app.back();
      else await app.press("id:onboarding-back-to-app");
      await app.waitFor(input);
      expect(JSON.parse(app.storage()[key]!).mode.computerId).toBe("saved");
    } else {
      const width = () => app.layout("id:app-root")!.width;
      const initial = width();
      const modifier = platform === "macos" ? "cmd" : "ctrl";
      await app.keyboard.press(modifier + "+plus");
      await app.waitUntil(() => width() < initial);
      await app.keyboard.press(modifier + "+0");
      await app.waitUntil(() => width() === initial);
    }
    expect(app.value(input)).toBe(draft);
    await app.clear(input);
    await app.waitUntil(() => !app.enabled(send));
    expect(app.value(input)).toBe("");
  });
}
