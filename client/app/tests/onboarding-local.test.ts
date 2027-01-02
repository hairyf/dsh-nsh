import { expect, open, test } from "nsh/test";

const fixture = "./onboarding-local.fixture.tsx";

test("phone: measured files and a remote connection never imply a ready local runtime", async () => {
  const footprint = {
    freeStorageBytes: 0,
    unpackedBytes: 512 * 1024 ** 2,
    totalMemoryBytes: 8 * 1024 ** 3,
  };
  const app = await open(fixture, {
    platform: "android",
    width: 320,
    height: 640,
    reducedMotion: true,
    host: { params: { footprint } },
  });
  await app.setColorScheme("light");
  await app.waitFor("text:512 MiB");
  expect(app.texts().join(" ")).toContain("downloads and installs the runtime");
  expect(app.shows("text:0 MiB")).toBe(true);
  expect(app.shows("text:Unknown")).toBe(false);
  expect(app.shows("text:Available phone RAM")).toBe(false);
  expect(app.shows("text:First download")).toBe(false);
  expect(app.shows("text:8.0 GiB")).toBe(true);
  const title = app.layout("id:local-install-title")!;
  const facts = app.layout("id:local-install-resources")!;
  const button = app.layout("id:local-install-start")!;
  expect(title.y + title.height).toBeLessThanOrEqual(facts.y);
  expect(facts.y + facts.height).toBeLessThanOrEqual(button.y);
  expect(Math.abs(facts.width - button.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(app.layout("id:local-install-remote")!.width - button.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(title.x - button.x)).toBeLessThanOrEqual(1);
  expect(button.width).toBeGreaterThanOrEqual(280);
  expect(app.shows("id:local-install-back")).toBe(false);
  await app.press("id:remote");
  expect(app.shows("id:local-install-done")).toBe(false);
  await app.setColorScheme("dark");
  await app.press("id:zh");
  await app.waitFor("text:在手机上运行");
  expect(app.texts().join(" ")).toContain("首次在手机上运行时会下载并安装运行环境");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-progress");
  expect(app.texts().some(s => s.includes("37%"))).toBe(true);
  await app.press("id:local-install-busy");
  await app.press("id:failure");
  await app.waitFor("id:local-install-error");
  expect(app.shows("id:local-install-progress")).toBe(false);
  expect(app.texts().join(" ").includes("do-not-display")).toBe(false);
  await app.press("id:local-install-retry");
  await app.waitFor("id:local-install-progress");
  await app.press("id:success");
  await app.waitFor("id:local-install-done");
  await app.press("id:local-install-done");
  await app.waitFor("text:done:0:2");
});

test("phone: first Android setup distinguishes estimates and live device readings", async () => {
  const footprint = {
    freeStorageBytes: 300 * 1024 ** 2,
    availableMemoryBytes: 0,
    totalMemoryBytes: 4 * 1024 ** 3,
  };
  const app = await open(fixture, {
    platform: "android",
    width: 390,
    height: 844,
    host: { params: { footprint } },
  });
  await app.waitFor("text:4.0 GiB");
  expect(app.shows("text:First download")).toBe(true);
  expect(app.shows("text:Installed size")).toBe(true);
  expect(app.shows("text:~300–410 MiB")).toBe(true);
  expect(app.shows("text:~0.8–1.0 GiB")).toBe(true);
  const rows = [
    "First download",
    "Installed size",
    "Free phone storage",
    "Available phone RAM",
    "Total phone RAM",
  ];
  let bottom = 0;
  for (const label of rows) {
    const row = app.layout("text:" + label)!;
    expect(row.y).toBeGreaterThanOrEqual(bottom);
    expect(row.clipped).toBe(false);
    bottom = row.y + row.height;
  }
  expect(app.shows("text:0 MiB")).toBe(true);
  expect(app.texts().join(" ")).toContain("Storage is low");
  expect(app.texts().join(" ")).toContain("less than 5 GiB");
  await app.press("id:local-install-start");
  await app.waitFor("id:local-install-progress");
});

test("phone: iOS unpacks its bundle even when memory and storage are unavailable", async () => {
  const app = await open(fixture, { platform: "ios", width: 320, height: 640 });
  await app.waitFor("id:local-install-start");
  expect(app.shows("text:First download")).toBe(false);
  expect(app.shows("text:Unknown")).toBe(false);
  expect(app.texts().join(" ")).toContain("unpacks the bundled runtime");
});

test("phone: an already connected local runtime continues without setup", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true });
  await app.waitFor("id:success");
  await app.press("id:success");
  await app.waitFor("id:local-install-done");
  expect(app.shows("id:local-install-start")).toBe(false);
  expect(app.shows("id:local-install-progress")).toBe(false);
  await app.press("id:local-install-done");
  await app.waitFor("text:done:0:0");
});

for (const exit of ["back", "remote"]) {
  test(`phone: ${exit} cancels a pending local choice exactly once`, async () => {
    const app = await open(fixture, { platform: "android", width: 390, height: 844, reducedMotion: true });
    await app.waitFor("id:local-install-start");
    await app.press("id:local-install-start");
    await app.waitFor("id:local-install-progress");
    if (exit === "back") await app.back();
    else await app.press("id:local-install-remote");
    await app.waitFor(`text:${exit}:1:1`);
  });
}
