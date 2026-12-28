import { expect, open, test } from "nsh/test";

test("local update requires confirmation, survives sidebar remount and retries after failure", async () => {
  const app = await open("./runtime-update.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 700,
    reducedMotion: true,
  });
  const chip = "id:runtime-update";
  expect(app.shows(chip)).toBe(false);
  await app.press("id:connect");
  await app.waitFor(chip);
  await app.press("id:disconnect");
  expect(app.shows(chip)).toBe(false);
  await app.press("id:connect");
  await app.waitFor(chip);
  await app.press(chip);
  await app.waitFor("text:0.3.0-rc.2 → 0.3.0-rc.5");
  expect(app.texts().some((s) => s.includes("global CLI"))).toBe(true);
  await app.press("text:Cancel");
  expect(app.shows("text:applies:0 version:0.3.0-rc.2")).toBe(true);
  expect(app.shows("text:polls:0")).toBe(true);
  await app.press(chip);
  await app.press("text:Update and restart");
  await app.waitFor("text:Downloading and installing in an isolated folder · 58%");
  await app.press("text:Hide");
  await app.waitFor("text:58%");
  await app.press("id:toggle");
  expect(app.shows(chip)).toBe(false);
  await app.press("id:toggle");
  await app.waitFor("text:58%");
  await app.press("id:finish");
  await app.waitFor("text:Retry update");
  await app.waitFor("text:Verification failed");
  await app.press("role:button[Close]");
  await app.waitFor("text:Verification failed", { state: "gone" });
  await app.press(chip);
  expect(app.shows("text:Verification failed")).toBe(false);
  await app.press("id:runtime-update-dialog >> text:Retry update");
  await app.waitFor("text:Hide");
  await app.press("text:Hide");
  await app.press("id:finish");
  await app.waitFor("text:Updated");
  expect(app.shows("text:applies:2 version:0.3.0-rc.5")).toBe(true);
  await app.press(chip);
  await app.waitFor("text:Update complete");
  await app.press("text:Done");
  expect(app.shows(chip)).toBe(false);
});
