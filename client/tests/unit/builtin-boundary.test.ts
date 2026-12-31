import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { adapterOrder, catalog } from "../../registry/catalog";
import { terminalCommands } from "../../registry/terminal";

test("client loads built-ins through the shared registry", () => {
  const root = resolve(import.meta.dir, "../../..");
  const ids = [
    ...adapterOrder.map((name) => catalog.meta(name)!.id),
    ...terminalCommands.map((command) => command.name),
  ];
  const violations: string[] = [];
  for (const file of new Bun.Glob(
    "client/{app,shared,tui,inject,components,tests}/**/*.{ts,tsx}",
  ).scanSync(root)) {
    const source = readFileSync(resolve(root, file), "utf8");
    for (const id of ids) {
      if (["'", '"', "`"].some((q) => source.includes(q + id + q)))
        violations.push(file + ": " + id);
    }
    if (/plugins\/builtin\//.test(source)) violations.push(file);
  }
  expect(violations).toEqual([]);
});
