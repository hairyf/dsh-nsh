import { expect, open, test } from "nsh/test";

test("diagnostics uses the same settings column as environment", async () => {
  for (const width of [1440, 430]) {
    const options = { platform: "windows" as const, width, height: 900 };
    const environment = await open("./environment.fixture.tsx", options);
    await environment.waitFor("id:app-environment-page");
    const column = environment.layout("id:app-environment-page")!;
    const title = environment.layout("text:Environment")!;
    const diagnostics = await open("./diagnostics.fixture.tsx", options);
    await diagnostics.waitFor("id:logging-export");
    const page = diagnostics.layout("id:app-diagnostics-page")!;
    expect(page.x).toBe(column.x);
    expect(page.width).toBe(column.width);
    expect(diagnostics.layout("text:Diagnostics")!.x).toBe(title.x);
  }
});

test("an iPad share sheet receives only the confirmed diagnostic ZIP", async () => {
  // NSH headless supplies no app data directory. Stand in for the filesystem
  // and the share host while exercising the actual ZIP staging and sheet args.
  const files: string[] = [];
  const shares: { files: string[]; anchor: unknown }[] = [];
  const app = await open("./diagnostics.fixture.tsx", {
    platform: "ios",
    width: 820,
    height: 1080,
    modules: {
      process: { default: { dataDir: "/data" } },
      "fs/promises": {
        mkdir: null,
        readdir: [],
        writeFile: (path: string) => {
          files.push(path);
        },
        unlink: (path: string) => {
          files.splice(files.indexOf(path), 1);
        },
      },
      "nsh-extra": {
        "Share.available": true,
        "Share.show": (args) => {
          shares.push(args);
          return { action: "shared", target: "Files" };
        },
      },
    },
  });
  await app.waitFor("id:logging-export");
  await app.press("id:logging-export");
  expect(shares).toEqual([]);
  expect(files).toEqual([]);
  await app.press("id:logging-confirm");
  await app.waitFor("text:Diagnostics shared");
  expect(shares).toHaveLength(1);
  expect(!!shares[0].anchor).toBe(true);
  expect(shares[0].files).toEqual(files);
  expect(shares[0].files).toHaveLength(1);
  expect(shares[0].files[0].startsWith("/data/diagnostics-exports/")).toBe(true);
  expect(shares[0].files[0].endsWith(".zip")).toBe(true);
});

test("an unavailable share sheet does not report a failed export", async () => {
  const app = await open("./diagnostics.fixture.tsx", { platform: "ios" });
  await app.waitFor("id:logging-export");
  await app.press("id:logging-export");
  await app.press("id:logging-confirm");
  await app.waitFor("text:Bundle saved locally. Could not share it. Try again.");
  expect(app.shows("text:Bundles saved: 1")).toBe(true);
  expect(await app.fake("nsh-extra/share", "shares")).toEqual([]);
});

test("diagnostic privacy confirmation cancels and rechecks a concurrent preference change", async () => {
  const app = await open("./diagnostics.fixture.tsx", {
    platform: "windows",
    width: 1440,
    height: 900,
    colorScheme: "light",
    host: { params: { changed: true } },
  });
  await app.waitFor("id:logging-export");
  await app.press("id:logging-export");
  await app.waitFor("id:logging-export-confirm");
  await app.press("text:Cancel");
  expect(app.shows("text:Bundles saved: 1")).toBe(false);
  await app.press("id:logging-export");
  await app.press("id:logging-confirm");
  await app.waitFor("text:Privacy settings changed. Please confirm again.");
  expect(app.shows("text:Bundles saved: 1")).toBe(false);
  await app.press("id:logging-confirm");
  await app.waitFor("text:Bundles saved: 1");
  await app.press("id:logging-history");
  await app.waitFor("text:exit code 42");
  await app.press("id:logging-recovery");
  await app.waitFor("text:Restored from backup");
});

test("narrow diagnostics retries, changes level and browses phone logs in place", async () => {
  for (const [platform, width, height] of [
    ["windows", 430, 900],
    ["ios", 375, 812],
    ["android", 360, 800],
  ] as const) {
    const app = await open("./diagnostics.fixture.tsx", {
      platform,
      width,
      height,
      colorScheme: "dark",
      host: { params: { fail: true, compact: true } },
    });
    await app.waitFor("text:Retry");
    expect(app.shows("text:private details")).toBe(false);
    await app.press("text:Retry");
    await app.waitFor("text:Trace");
    await app.press("text:Trace");
    await app.waitFor("text:Warn");
    await app.press("text:Warn");
    await app.waitFor("text:Trace", { state: "gone" });
    await app.press("label:Include sensitive payloads in diagnostics");
    await app.waitUntil(
      () =>
        app.accessibility("label:Include sensitive payloads in diagnostics")?.checked === "true",
    );
    await app.press("id:logging-open-folder");
    if (platform !== "windows") {
      await app.waitFor("text:app.log");
      await app.press("text:app.log");
      await app.waitFor("text:Debug sessions/list");
    }
    await app.press("id:logging-export");
    await app.waitFor("id:logging-export-confirm");
    await app.press("text:Cancel");
    expect(app.shows("id:logging-export-confirm")).toBe(false);
  }
});
