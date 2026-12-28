import { expect, open, test } from "nsh/test";

const out = "__OUTPUT__";
for (const name of ["cmd", "tui-home"]) {
  test(`README: ${name}`, async () => {
    const app = await open(`./${name}.tsx`, {
      width: 8 * 161,
      height: 16 * 46,
      colorScheme: "dark",
      reducedMotion: true,
    });
    const input = name === "cmd" ? "id:tui-composer-input" : "id:tui-launchpad-input";
    await app.waitFor(input);
    await app.waitFor("id:tui-wordmark");
    if (name === "cmd") await app.waitFor("id:tui-panel-tab-info");
    expect(app.shows("id:tui-split-panel")).toBe(name === "cmd");
    expect(app.shows("id:tui-launchpad-workspace")).toBe(false);
    expect(app.shows("id:tui-launchpad-runtime")).toBe(false);
    expect(app.value(input)).toBe("");
    const bytes = await app.screenshot(`${out}/${name}.json`);
    const frame = JSON.parse(new TextDecoder().decode(bytes));
    const text = frame.rows
      .map((row: { symbol: string }[]) => row.map((c) => c.symbol).join(""))
      .join("\n");
    const expected =
      name === "cmd"
        ? [
            "Atlas search",
            "function matches",
            "bun test search",
            "12 pass, 0 fail",
            "Context & usage",
          ]
        : ["Say something, or type / for commands", "Sessions & workspaces"];
    for (const label of expected) expect(text.includes(label)).toBe(true);
  });
}
