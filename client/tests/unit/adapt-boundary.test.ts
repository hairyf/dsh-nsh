import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { adapterOrder, catalog } from "../../../plugins/registry/catalog";
import { resolve } from "node:path";

test("client uses the shared adapter registry, not individual plugin modules or ids", () => {
  const root = resolve(import.meta.dir, "../../..");
  const ids = adapterOrder.map((name) => catalog.meta(name)!.id);
  const violations: string[] = [];
  for (const file of new Bun.Glob(
    "client/{app,shared,tui,inject,components,tests}/**/*.{ts,tsx}",
  ).scanSync(root)) {
    const source = readFileSync(resolve(root, file), "utf8");
    for (const id of ids) {
      if (["'", '"', "`"].some((q) => source.includes(q + id + q)))
        violations.push(file + ": " + id);
    }
    if (/plugins\/adapt\//.test(source)) violations.push(file);
  }
  expect(violations).toEqual([]);
});
