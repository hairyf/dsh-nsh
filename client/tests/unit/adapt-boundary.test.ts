import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

test("client uses the shared adapter registry, not individual plugin modules or ids", () => {
  const root = resolve(import.meta.dir, "../../..");
  const plugins = readdirSync(resolve(root, "plugins/adapt"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const violations: string[] = [];
  for (const file of new Bun.Glob(
    "client/{app,shared,tui,components,tests}/**/*.{ts,tsx}",
  ).scanSync(root)) {
    const source = readFileSync(resolve(root, file), "utf8");
    for (const plugin of plugins) {
      if (
        source.includes(`plugins/adapt/${plugin}/`) ||
        ["'", '"', "`"].some(
          (q) =>
            source.includes(`${q}${plugin}${q}`) || source.includes(`plugins/adapt/${plugin}${q}`),
        )
      ) {
        violations.push(`${file}: ${plugin}`);
      }
    }
  }
  expect(violations).toEqual([]);
});
