import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "android"] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`${platform} ${colorScheme}: white off thumb, contrasting on thumb and disabled switch`, async () => {
      const app = await open("./switch.fixture.tsx", {
        platform,
        colorScheme,
        width: 390,
        height: 720,
        reducedMotion: true,
      });
      const toggle = "role:switch[Multiple]";
      const locked = "role:switch[Locked]";
      await app.waitFor(toggle);
      expect(app.shows("text:#ffffff/none")).toBe(true);
      for (const checked of [true, false]) {
        await app.press(toggle);
        const thumb = checked && colorScheme === "dark" ? "#000000" : "#ffffff";
        expect(app.shows(`text:${thumb}/none`)).toBe(true);
        expect(app.accessibility(locked)?.checked).toBe(String(checked));
        expect(app.enabled(locked)).toBe(false);
        await expect(app.press(locked)).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
        expect(app.accessibility(toggle)?.checked).toBe(String(checked));
      }
    });
  }
}
