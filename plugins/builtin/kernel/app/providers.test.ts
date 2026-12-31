import { expect, open, test } from "nsh/test";

for (const local of [false, true]) {
  test("kernel provider names, icons and local selection: " + local, async () => {
    const app = await open("./providers.fixture.tsx", {
      platform: local ? "android" : "windows", width: local ? 390 : 1200, height: 800,
      colorScheme: local ? "light" : "dark", reducedMotion: true, host: { params: { local } },
    });
    await app.waitFor("id:model-group-provider");
    await app.press("id:model-group-provider");
    await app.waitFor("text:Kernel Antigravity");
    expect(app.shows("text:Kernel Codex")).toBe(true);
    expect(app.shows("text:Kernel Claude")).toBe(true);
    expect(app.shows("text:TH")).toBe(false);
    expect(app.shows("text:Local Antigravity")).toBe(false);
    expect(app.shows("text:Local Codex Cli")).toBe(false);
    expect(app.shows("text:Local Claude Code")).toBe(local);
    await app.press("text:Kernel Antigravity");
    await app.waitFor("text:Orchestrator (Neon)");
    expect(app.shows("text:TH")).toBe(false);
    await app.press("text:Default");
    await app.waitFor("text:third-kernel-agy/default");
  });
}
