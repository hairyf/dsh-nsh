import { expect, open, test } from "nsh/test";

test("log export handles cancellation and retries with a local ZIP on a paired device", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 430,
    height: 820,
    reducedMotion: true,
    host: { params: { remote: true, cancelAndFail: true } },
  });
  await app.press("id:export-logs");
  await app.waitFor("text:cancelled");
  expect(app.shows("text:Logs saved")).toBe(false);
  expect(app.shows("text:Action failed")).toBe(false);
  await app.press("id:export-logs");
  await app.waitFor("text:Could not export logs. Try again.");
  expect(app.shows("text:private details")).toBe(false);
  await app.press("role:button[Close]");
  await app.press("id:export-logs");
  await app.waitFor("text:valid ZIP");
  await app.waitFor("text:Logs saved");
});

test("switching devices discards an old mobile export before showing the share sheet", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "android",
    width: 360,
    height: 820,
    reducedMotion: true,
    host: { params: { holdExport: true } },
  });
  await app.press("id:export-logs");
  await app.press("text:Switch device");
  await app.waitFor("text:Switch device", { state: "gone" });
  expect(app.shows("text:valid ZIP")).toBe(false);
  await app.press("id:export-logs");
  await app.waitFor("text:Logs shared");
});

test("desktop keeps the DSH source independent of the toolchain mode", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 1240,
  });
  await app.waitFor("text:Automatic");
  await app.press("text:Automatic");
  await app.press("role:option[npmmirror (China)]");
  await app.waitFor("text:npmmirror (China)");
  await app.waitFor("id:mode-row >> text:Auto");
});

test("runtime status and diagnostics are available without a Web launcher", async () => {
  for (const [platform, width, colorScheme] of [
    ["windows", 960, "light"],
    ["windows", 430, "dark"],
    ["android", 360, "light"],
    ["ios", 390, "dark"],
  ] as const) {
    const app = await open("./environment.fixture.tsx", {
      platform,
      width,
      height: 900,
      colorScheme,
    });
    await app.waitFor("text:DeepSeek Harness NSH");
    expect(app.shows("text:Connected")).toBe(true);
    expect(app.shows("id:open-web-client")).toBe(false);
    await app.press("text:Run diagnostics");
    await app.waitFor("text:C:/…/profiles/nsh");
  }
});

test("environment shows tool resolution and saves each setting independently", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 1100,
    reducedMotion: true,
  });
  await app.waitFor("text:C:/private/dsh");
  for (const text of [
    "versions only",
    "Missing",
    "Managed",
    "Compatible",
    "Incompatible",
    "System",
    "v22.0.1",
    "1.0.0 · windows-x64",
  ])
    expect(app.shows(`text:${text}`)).toBe(true);
  await app.press("text:Run diagnostics");
  await app.waitFor("text:C:/…/profiles/nsh");
  expect(app.shows("text:Connected")).toBe(true);
  await app.type("id:proxy-url", "http://localhost:7890");
  await app.press("text:Test");
  await app.waitFor("text:Proxy connected");
  await app.type("id:memory-limit", "1024");
  await app.press("id:memory-row >> text:Save");
  await app.waitFor("text:auto|1024|");
  await app.press("id:proxy-row >> text:Save");
  await app.waitFor("text:auto|1024|http://localhost:7890");
  await app.press("id:mode-row >> text:Auto");
  await app.press("role:option[Managed]");
  await app.waitFor("text:managed|1024|http://localhost:7890");
  await app.waitFor("text:Saved. Applies to new terminals and the next engine start.");
  expect(app.accessibility("label:Use managed Node.js")?.checked).toBe("true");
  expect(app.enabled("label:Use managed Node.js")).toBe(false);
});

test("invalid input and failed proxy tests do not disclose RPC errors", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 1100,
    reducedMotion: true,
  });
  await app.waitFor("id:proxy-url");
  await app.type("id:proxy-url", "bad");
  await app.press("text:Test");
  await app.waitFor("text:Proxy connection failed. Check the address.");
  expect(app.shows("text:private details")).toBe(false);
  await app.press("text:Test");
  await app.press("role:button[Close]");
  await app.waitFor("text:Proxy connection failed. Check the address.", { state: "gone" });
  await app.type("id:memory-limit", "-1");
  await app.press("id:memory-row >> text:Save");
  await app.waitFor("text:Enter 256–65536 MB or leave blank for automatic memory.");
});

test("long paths are shortened, hover reveals the original and copying uses a dismissible overlay", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 880,
    reducedMotion: true,
  });
  await app.waitFor("text:C:/…/bin/node.exe");
  await app.hover("text:C:/…/bin/node.exe");
  await app.waitFor("text:C:/Users/test/tools/bin/node.exe");
  await app.press("text:C:/…/bin/node.exe");
  await app.waitFor("text:full path copied");
  await app.waitFor("text:Path copied to clipboard");
  await app.press("role:button[Close]");
  await app.waitFor("text:Path copied to clipboard", { state: "gone" });
  await app.press("text:Copy environment info");
  await app.waitFor("text:summary copied");
  await app.waitFor("text:Environment info copied to clipboard");
  expect(app.shows("id:app-environment-page >> text:Environment info copied to clipboard")).toBe(
    false,
  );
});

test("the runtime address appears only while hovering the connected badge", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 900,
    reducedMotion: true,
  });
  const address = "text:http://127.0.0.1:4820";
  await app.waitFor("text:Connected");
  expect(app.texts("id:environment-runtime").join("")).not.toContain("127.0.0.1");
  await app.hover("text:Connected");
  await app.waitFor(address);
  await app.hover("text:DeepSeek Harness NSH");
  await app.waitFor(address, { state: "gone" });
});

for (const [platform, width, colorScheme] of [
  ["windows", 960, "dark"],
  ["windows", 430, "light"],
  ["android", 390, "dark"],
] as const) {
  test(
    platform +
      " " +
      width +
      ": automatic tools reflect the source and wait for a successful install",
    async () => {
      const app = await open("./environment.fixture.tsx", {
        platform,
        width,
        colorScheme,
        height: 1300,
        reducedMotion: true,
        host: { params: { hold: true, failOnce: true } },
      });
      const node = "label:Use managed Node.js";
      await app.waitFor(node);
      for (const [label, field] of [
        ["Proxy address", "proxy-row"],
        ["Service memory limit", "memory-row"],
        ["Toolchain mode", "mode-row"],
      ]) {
        const title = app.layout("text:" + label)!;
        const control = app.layout("id:" + field)!;
        if (width < 600) {
          expect(control.y).toBeGreaterThan(title.y + title.height);
          expect(Math.abs(control.x - title.x)).toBeLessThan(3);
        } else {
          expect(control.x).toBeGreaterThan(title.x + 100);
        }
      }
      const toolName = "id:environment-tool-DSH >> text:DSH";
      const name = app.layout(toolName)!;
      const version = app.layout("text:1.2.3")!;
      const path = app.layout("text:C:/private/dsh")!;
      const status = app.layout("id:environment-tool-DSH >> text:Compatible")!;
      const connected = app.layout("text:Connected")!;
      const runtimeTitle = "text:DeepSeek Harness NSH";
      expect(app.texts("id:environment-runtime")).not.toContain("nsh");
      expect(connected.x).toBeGreaterThan(app.layout(runtimeTitle)!.x + 120);
      expect(app.spanStyle(toolName).color).toBe(app.spanStyle(runtimeTitle).color);
      expect(version.x - name.x - name.width).toBeLessThan(16);
      expect(Math.abs(version.y - name.y)).toBeLessThan(8);
      expect(status.y).toBeGreaterThan(name.y);
      expect(Math.abs(status.y - path.y)).toBeLessThan(8);
      expect(app.accessibility(node)?.checked).toBe("false");
      expect(app.enabled(node)).toBe(true);
      for (const tool of ["DSH", "npm", "pnpm"]) {
        const toggle = "label:Use managed " + tool;
        expect(app.accessibility(toggle)?.checked).toBe("true");
        expect(app.enabled(toggle)).toBe(false);
      }
      for (const selector of ["id:proxy-url", "id:memory-limit", "id:mode-row", node]) {
        expect(app.layout(selector)?.clipped).toBe(false);
      }
      for (const first of [true, false]) {
        await app.press(node);
        await app.waitFor("text:Downloading…");
        expect(app.enabled(node)).toBe(false);
        expect(app.accessibility(node)?.checked).toBe("false");
        await expect(app.press(node)).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
        await app.press("text:Finish download");
        if (first) {
          await app.waitFor("text:Could not install managed tools. Try again.");
          expect(app.shows("text:private details")).toBe(false);
          expect(app.shows("text:System")).toBe(true);
          expect(app.accessibility(node)?.checked).toBe("false");
          expect(app.enabled(node)).toBe(true);
          await app.press("role:button[Close]");
          await app.waitFor("text:Action failed", { state: "gone" });
        }
      }
      await app.waitFor('text:{"Node.js":true}');
      await app.waitFor("text:C:/managed/node.exe");
      expect(app.accessibility(node)?.checked).toBe("true");
      await app.press(node);
      await app.waitFor('text:{"Node.js":false}');
      await app.waitFor("text:C:/…/bin/node.exe");
      expect(app.accessibility(node)?.checked).toBe("false");
    },
  );
}

test("older hosts display the detected source without treating terminal command switches as tool overrides", async () => {
  const app = await open("./environment.fixture.tsx", {
    platform: "windows",
    width: 960,
    height: 950,
    reducedMotion: true,
    host: { params: { legacy: true } },
  });
  await app.waitFor("label:Use managed DSH");
  expect(app.accessibility("label:Use managed DSH")?.checked).toBe("true");
  expect(app.accessibility("label:Use managed Node.js")?.checked).toBe("false");
  expect(app.enabled("label:Use managed Node.js")).toBe(false);
});
