import { expect, open, test } from "nsh/test";
const fixture = "./file-picker.fixture.tsx";
const id = (part: string) => `id:file-picker-${part}`;
for (const platform of ["windows", "android"] as const) {
  test(`directory picker: ${platform} breadcrumbs, retry, new folder and multi-selection`, async () => {
    const width = platform === "windows" ? 880 : 340;
    const app = await open(fixture, {
      platform,
      width,
      height: 680,
      reducedMotion: true,
      colorScheme: platform === "windows" ? "light" : "dark",
    });
    await app.press("id:folders");
    await app.waitFor(id("entry-0"));
    const frame = app.layout(id("dialog"))!;
    expect(frame.width).toBeLessThanOrEqual(width);
    expect(frame.height).toBeLessThanOrEqual(680);
    expect(app.shows("text:escape")).toBe(false);
    expect(app.shows("text:data.ts")).toBe(false);
    expect(app.layout(id("choose"))!.x).toBeGreaterThan(app.layout(id("cancel"))!.x);
    await app.press(id("toggle-0"));
    await app.press(id("entry-1"));
    await app.waitFor("text:offline");
    await app.press(id("retry"));
    await app.waitFor("text:没有子目录");
    await app.press(id("crumb-0"));
    await app.press(id("new"));
    await app.type(id("name"), "notes");
    await app.press(id("create"));
    await app.waitFor("text:notes");
    await app.press(id("current"));
    await app.press(id("choose"));
    await app.waitFor("text:result:/home/alpha|/home/notes");
  });
}
test("system picker results never fall through to browsing, including cancellation and invalid selections", async () => {
  const app = await open(fixture, { platform: "windows" });
  for (const [action, value] of [
    ["cancel", "cancelled"],
    ["native", "C:\\one|C:\\folder"],
    ["outside", "rejected"],
    ["images", "images:0"],
    ["bounds", "true"],
  ]) {
    await app.press(`id:${action}`);
    await app.waitFor(`text:result:${value}`);
    expect(app.shows(id("dialog"))).toBe(false);
    expect(app.shows("text:calls:0")).toBe(true);
  }
});
test("file picker: hidden entries, back, invalidation and re-entry", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 375,
    height: 670,
    reducedMotion: true,
  });
  await app.press("id:file");
  await app.press(id("entry-2"));
  await app.waitFor("text:result:cancelled");
  await app.press("id:file");
  await app.press(id("entry-0"));
  await app.press(id("back"));
  expect(app.shows("text:.env")).toBe(false);
  await app.press(id("hidden"));
  await app.press("text:.env");
  await app.press(id("choose"));
  await app.waitFor("text:result:/home/.env");
});
test("file bytes are loaded only from the client adapter after confirmation", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 350,
    height: 600,
    reducedMotion: true,
  });
  await app.press("id:bytes");
  await app.press("text:data.ts");
  await app.press(id("choose"));
  await app.waitFor("text:result:/home/data.ts:512");
});
test("remote store never lists on client, known roots stay selectable", async () => {
  const app = await open(fixture, { platform: "windows", reducedMotion: true });
  await app.press("id:remote");
  await app.press(id("toggle-0"));
  await app.press(id("choose"));
  await app.waitFor("text:result:/server");
  expect(app.shows("text:calls:0")).toBe(true);
});
test("official NSH file and image options and unmodified too-large result", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 375,
    height: 700,
    reducedMotion: true,
  });
  const requests: string[] = [];
  app.onPick((pick) => {
    requests.push(
      pick.kind === "files"
        ? `${pick.limit}:${pick.maxSize}`
        : `${pick.maxDimension}:${pick.quality?.toFixed(1)}`,
    );
    return pick.kind === "files"
      ? [{ name: "too-long.txt", data: new Uint8Array([1, 2, 3]) }]
      : null;
  });
  await app.press("id:official");
  await app.waitFor("text:result:tooLarge:true");
  await app.press("id:photo");
  await app.waitFor("text:result:photos:0");
  expect(requests).toEqual(["3:2", "160:0.9"]);
  expect(app.shows(id("dialog"))).toBe(false);
});
test("unsupported platform starts at the service's default directory, back dismisses", async () => {
  const app = await open(fixture, {
    platform: "android",
    width: 375,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:default");
  await app.waitFor(id("entry-0"));
  expect(app.shows("text:default")).toBe(true);
  await app.back();
  await app.waitFor("text:result:cancelled");
  expect(app.shows(id("dialog"))).toBe(false);
});
test("unavailable native bytes picker stays in the dialog without granted roots", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 390,
    height: 680,
    reducedMotion: true,
  });
  await app.press("id:no-grants");
  await app.waitFor("text:暂无已授权的本机目录");
  await app.press(id("retry"));
  await app.waitFor(id("retry"));
  await app.keyboard.press("escape");
  await app.waitFor("text:result:files:0");
  expect(app.shows(id("dialog"))).toBe(false);
});
