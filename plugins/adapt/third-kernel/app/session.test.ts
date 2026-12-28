import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1280, "light"],
  ["windows", 500, "dark"],
  ["android", 360, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(`session icons follow the idle row, provider and activation on ${platform} ${width}`, async () => {
    const app = await open("./session.fixture.tsx", {
      platform,
      width,
      height: 800,
      colorScheme,
      reducedMotion: true,
    });
    await app.waitFor("label:Codex");
    expect(app.layout("text:plain")?.x).toBe(16);
    expect(app.layout("label:Codex")?.x).toBe(16);
    expect(app.layout("text:history")?.x).toBe(35);
    expect(app.shows("id:sidebar-session-nested >> label:Antigravity")).toBe(true);
    for (const id of ["running", "unread", "archived", "blank"]) {
      expect(app.shows("id:sidebar-session-" + id + " >> label:Antigravity")).toBe(false);
    }
    expect(app.shows("id:session-running")).toBe(true);
    expect(app.shows("id:session-unread")).toBe(true);
    await app.press("id:sidebar-session-history");
    await app.waitFor("label:Claude Code");
    await app.press("id:sidebar-session-plain");
    expect(app.shows("label:Claude Code")).toBe(false);
    expect(app.layout("text:history")?.x).toBe(16);
    await app.press("id:sidebar-session-nested");
    expect(app.shows("label:Antigravity")).toBe(false);
    expect(app.layout("text:nested")?.x).toBe(38);
    await app.press("id:sidebar-session-nested");
    await app.waitFor("label:Antigravity");
  });
}
