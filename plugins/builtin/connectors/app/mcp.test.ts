import { expect, open, test } from "nsh/test";

for (const width of [1035, 360])
  test("MCP import paths " + width, async () => {
    const app = await open("./mcp.fixture.tsx", {
      platform: width === 360 ? "android" : "windows",
      colorScheme: width === 360 ? "light" : "dark",
      width,
      height: 800,
      reducedMotion: true,
      host: { params: { importPaths: true } },
    });
    await app.waitFor("id:mcp-import");
    await app.press("id:mcp-import");
    await app.waitFor("id:mcp-pick-repl");
    expect(app.texts().join("")).toContain("C:\\…\\bin\\node_repl.exe");
    expect(
      app.shows(
        "label:C:\\Program Files\\WindowsApps\\Example App\\resources\\runtime\\bin\\node_repl.exe",
      ),
    ).toBe(true);
    await app.press("id:mcp-source-claude-code");
    await app.waitFor("id:mcp-pick-react");
    expect(app.shows("label:D:/projects/oss/diana")).toBe(true);
    expect(app.shows("text:项目目录不可用。")).toBe(true);
    expect(app.accessibility("id:mcp-pick-react")?.disabled).toBe(true);
    await app.press("id:mcp-source-kimi-code");
    await app.waitFor("text:未找到配置文件。");
    await app.press("id:mcp-cancel");
  });

for (const width of [500, 1200])
  test(`MCP ${width}: add without a list, refresh without losing draft and save`, async () => {
    const app = await open("./mcp.fixture.tsx", {
      platform: "windows",
      width,
      height: 940,
      reducedMotion: true,
    });
    await app.waitFor("id:mcp-add");
    await app.press("id:mcp-add");
    await app.type("id:mcp-name", "example");
    await app.type("id:mcp-url", "https://example.invalid/mcp");
    expect(app.accessibility("label:Save")?.disabled).toBe(true);
    await app.press("id:mcp-dialog-refresh");
    await app.waitUntil(() => !app.accessibility("label:Save")?.disabled);
    expect(app.value("id:mcp-name")).toBe("example");
    await app.press("label:Save");
    await app.waitFor("label:example");
    expect(app.shows("id:mcp-name")).toBe(false);
    await app.press("id:mcp-server-saved");
    await app.waitFor("id:mcp-probe");
    await app.press("id:mcp-probe");
    await app.waitFor("text:Connected, 1 tool");
    await app.type("id:mcp-name", "-edited");
    const edited = app.value("id:mcp-name");
    expect(app.accessibility("id:mcp-probe")?.disabled).toBe(true);
    await app.press("id:mcp-save");
    await app.waitFor("label:" + edited);
    await app.press("id:mcp-enabled-saved");
    await app.waitUntil(() => app.accessibility("id:mcp-enabled-saved")?.checked === "false");
    await app.press("id:mcp-server-saved");
    await app.press("label:Remove");
    await app.press("label:Confirm removal");
    await app.waitFor("text:No custom servers yet.");
  });

for (const width of [390, 1035])
  test(`MCP ${width}: import from the connectors tab, retry a scan and select unique servers`, async () => {
    const app = await open("./mcp.fixture.tsx", {
      platform: width === 390 ? "android" : "windows",
      colorScheme: width === 390 ? "dark" : "light",
      width,
      height: 900,
      reducedMotion: true,
    });
    await app.press("id:library-tab-plugins");
    await app.waitFor("id:plugins-page");
    await app.press("id:library-tab-connectors");
    await app.waitFor("id:mcp-import");
    await app.press("id:mcp-import");
    await app.waitFor("text:Could not scan for servers. Try again.");
    await app.press("id:mcp-rescan");
    await app.waitFor("id:mcp-pick-first");
    expect(app.accessibility("id:mcp-pick-blocked")?.disabled).toBe(true);
    expect(app.accessibility("id:mcp-pick-first")?.checked).toBe("true");
    await app.press("id:mcp-pick-clone");
    expect(app.accessibility("id:mcp-pick-first")?.checked).toBe("false");
    await app.press("id:mcp-source-claude-code");
    await app.waitFor("id:mcp-pick-second");
    expect(app.accessibility("id:mcp-pick-second")?.checked).toBe("false");
    await app.press("id:mcp-pick-second");
    await app.press("id:mcp-import-selected");
    await app.waitFor("id:mcp-local-acknowledge");
    expect(app.accessibility("id:mcp-local-confirm")?.disabled).toBe(true);
    await app.press("id:mcp-local-acknowledge");
    await app.press("id:mcp-local-confirm");
    await app.waitFor("text:Imported");
    await app.press("id:mcp-cancel");
    await app.waitFor("id:mcp-card-second");
    const first = app.layout("id:mcp-card-clone")!;
    const second = app.layout("id:mcp-card-second")!;
    if (width === 390) {
      expect(first.x).toBe(second.x);
      expect(first.y < second.y).toBe(true);
    } else {
      expect(first.y).toBe(second.y);
      expect(second.x - first.x - first.width).toBe(20);
    }
    await app.press("id:mcp-server-second");
    await app.waitFor("id:mcp-save");
    expect(app.shows("label:Remove")).toBe(false);
    await app.press("id:mcp-cancel");
  });

test("changing device clears the MCP dialog and its draft", async () => {
  const app = await open("./mcp.fixture.tsx", {
    platform: "windows",
    width: 1035,
    height: 648,
    reducedMotion: true,
  });
  await app.press("id:mcp-add");
  await app.type("id:mcp-name", "Old draft");
  await app.keyboard.press("mod+shift+4");
  await app.waitFor("id:mcp-dialog", { state: "gone" });
  await app.waitFor("text:No custom servers yet.");
  await app.press("id:mcp-add");
  await app.waitFor("id:mcp-name");
  expect(app.value("id:mcp-name")).toBe("");
});

test("stdio working directory is chosen, cancelled and cleared without editing the path", async () => {
  const app = await open("./mcp.fixture.tsx", {
    platform: "android",
    width: 390,
    height: 940,
    reducedMotion: true,
  });
  await app.press("id:mcp-add");
  await app.press("text:stdio");
  await app.press("id:mcp-cwd-choose");
  await app.waitFor("id:file-picker-choose");
  await app.press("id:file-picker-choose");
  await app.waitFor("label:/projects");
  await app.press("id:mcp-cwd-choose");
  await app.press("id:file-picker-cancel");
  await app.press("id:mcp-cwd-clear");
  expect(app.shows("label:/projects")).toBe(false);
});
