import { open, test, expect } from "nsh/test";
for (const [platform, width, colorScheme] of [
  ["windows", 1200, "light"],
  ["windows", 480, "dark"],
  ["android", 360, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(
    platform + " " + width + " dynamic extension registration, cleanup and re-entry",
    async () => {
      const app = await open("./extension-host.fixture.tsx", {
        platform,
        width,
        height: 800,
        colorScheme,
      });
      await app.waitFor("id:fallback");
      for (let i = 0; i < 2; i++) {
        await app.press("id:enable");
        await app.waitFor("id:contributed");
        expect(app.count("id:contributed")).toBe(1);
        await app.press("id:disable");
        await app.waitFor("id:fallback");
        expect(app.shows("id:contributed")).toBe(false);
      }
    },
  );
}
