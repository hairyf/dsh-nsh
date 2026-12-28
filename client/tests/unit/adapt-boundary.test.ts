import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

test("client uses the shared adapter registry, not individual plugin modules or ids", () => {
  const root = resolve(import.meta.dir, "../../..");
  const plugins = readdirSync(resolve(root, "plugins/adapt"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const ids = plugins.flatMap((plugin) => {
    const meta = resolve(root, "plugins/adapt", plugin, "meta.ts");
    if (!existsSync(meta)) return [];
    return Array.from(
      readFileSync(meta, "utf8").matchAll(/\bid:\s*["']([^"']+)["']/g),
      (match) => match[1],
    );
  });
  const violations: string[] = [];
  for (const file of new Bun.Glob(
    "client/{app,shared,tui,inject,components,tests}/**/*.{ts,tsx}",
  ).scanSync(root)) {
    const source = readFileSync(resolve(root, file), "utf8");
    for (const id of ids) {
      if (["'", '"', "`"].some((q) => source.includes(q + id + q)))
        violations.push(file + ": " + id);
    }
    for (const plugin of plugins) {
      const path = "plugins/adapt/" + plugin;
      if (source.includes(path + "/") || ['"', "'"].some((q) => source.includes(path + q)))
        violations.push(file);
    }
  }
  expect(violations).toEqual([]);
});
