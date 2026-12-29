import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [["windows", 1400, "dark"], ["windows", 500, "light"], ["android", 390, "dark"]] as const) {
  test(`${platform} ${width}: usage distinguishes the same model across providers`, async () => {
    const app = await open("./detail-panel.fixture.tsx", {
      platform, width, height: 900, colorScheme, reducedMotion: true, host: { params: { usage: true } },
    });
    const compact = width < 900;
    const prefix = compact ? "id:settings-entry-" : "id:settings-nav-";
    await app.waitFor("id:app-composer-input");
    if (compact) await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-settings");
    await app.waitFor(prefix + "usage");
    expect(app.layout(prefix + "usage")!.y).toBeGreaterThan(app.layout(prefix + "providers")!.y);
    await app.press(prefix + "usage");
    await app.waitFor("id:usage-summary");
    expect(app.texts("id:usage-summary").join("")).toContain("330");
    const summary = app.layout("id:usage-summary")!;
    const total = app.layout("id:usage-summary >> text:Total tokens")!;
    const output = app.layout("id:usage-summary >> text:Output tokens")!;
    expect(output.y > total.y + total.height).toBe(summary.width < 420);
    expect(app.texts().join("")).toContain("shared · alpha");
    expect(app.texts().join("")).toContain("shared · beta");
    await app.press("text:By provider");
    await app.waitFor("text:alpha");
    expect(app.texts().join("")).toContain("2 requests · 220 tokens · Cache 50%");
    expect(app.texts().join("")).not.toContain("shared · alpha");
    await app.press("id:usage-details-toggle");
    await app.waitFor("text:Cached tokens");
    await app.press("id:usage-details-toggle");
    await app.press("label:Time range");
    await app.press("text:Last 6 months");
    await app.waitFor("id:usage-activity-heatmap");
    await app.press("label:Time range");
    await app.press("text:Today");
    await app.waitFor("text:Hourly usage");
    await app.press("id:usage-reload");
    await app.waitFor("id:usage-summary");
  });
}
