import { expect, open, test } from "nsh/test";

for (const width of [500, 1200]) test(`MCP ${width}: add without a list, refresh without losing draft and save`, async () => {
  const app = await open("./mcp.fixture.tsx", { platform: "windows", width, height: 940, reducedMotion: true });
  await app.waitFor("id:mcp-add");
  await app.press("id:mcp-add");
  await app.type("id:mcp-name", "example");
  await app.type("id:mcp-url", "https://example.invalid/mcp");
  expect(app.accessibility("label:Save")?.disabled).toBe(true);
  await app.press("id:mcp-refresh");
  await app.waitUntil(() => !app.accessibility("label:Save")?.disabled);
  expect(app.value("id:mcp-name")).toBe("example");
  await app.press("label:Save");
  await app.waitFor("label:example");
  expect(app.shows("id:mcp-name")).toBe(false);
});

test("stdio working directory is chosen, cancelled and cleared without editing the path", async () => {
  const app = await open("./mcp.fixture.tsx", { platform: "android", width: 390, height: 940, reducedMotion: true });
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
