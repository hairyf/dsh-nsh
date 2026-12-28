import { expect, open, test } from "nsh/test";

for (const platform of ["windows", "android"] as const) {
  test(`${platform} pointer scales with the preview, passes touches through and releases the active cue`, async () => {
    const app = await open("./pointer.fixture.tsx", {
      platform,
      width: 400,
      height: 240,
      clock: {},
      colorScheme: platform === "android" ? "dark" : "light",
    });
    app.clock!.pause();
    const pointer = "id:cua-pointer";
    expect(app.shows(pointer)).toBe(false);
    await app.press("id:drag");
    expect(app.layout(pointer)).toEqual(app.layout("id:preview"));
    await app.clock!.runFor(620);
    await app.press("id:resize");
    await app.setViewport(320, 200);
    expect(app.layout(pointer)).toEqual(app.layout("id:preview"));
    await app.press("id:drag");
    await app.press("id:double");
    expect(app.count(pointer)).toBe(1);
    await app.press("id:invalid");
    expect(app.shows(pointer)).toBe(false);
    await app.press("id:static");
    await app.press("id:late");
    expect(app.shows(pointer)).toBe(true);
    await app.press("id:clear");
    await app.clock!.runFor(1500);
    expect(app.shows(pointer)).toBe(false);
  });

  test(`${platform} transient overlay follows its window and detaches with its host`, async () => {
    const app = await open("./pointer.fixture.tsx", { platform, width: 720, height: 600 });
    const pointer = "id:cua-pointer";
    const bounds = () => {
      const { x, y, width, height } = app.layout(pointer)!;
      return { x, y, width, height };
    };
    await app.press("id:drag");
    await app.press("id:start");
    expect(bounds()).toEqual({ x: 40, y: 60, width: 640, height: 400 });
    await app.press("id:move");
    expect(bounds()).toEqual({ x: 110, y: 60, width: 640, height: 400 });
    await app.setViewport(360, 320);
    expect(bounds()).toEqual({ x: 55, y: 30, width: 320, height: 200 });
    await app.press("id:toggle");
    expect(app.shows(pointer)).toBe(false);
    await app.press("id:toggle");
    expect(app.count(pointer)).toBe(1);
    await app.press("id:disconnect");
    expect(app.shows(pointer)).toBe(false);
  });
}
