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
        expect(app.layout("id:first")!.y < app.layout("id:contributed")!.y).toBe(true);
        expect(app.shows("id:wrong")).toBe(false);
        expect(app.shows("id:chain >> text:s") || app.shows("text:s")).toBe(true);
        expect(app.shows("id:wrap >> id:headline")).toBe(true);
        for (const id of ["single", "keyed", "chain"]) expect(app.count("id:" + id)).toBe(1);
        await app.press("id:disable");
        await app.waitFor("id:fallback");
        expect(app.shows("id:contributed")).toBe(false);
        expect(app.shows("id:headline")).toBe(true);
        for (const id of ["single", "keyed", "chain", "wrap"])
          expect(app.shows("id:" + id)).toBe(false);
      }
    },
  );
}
