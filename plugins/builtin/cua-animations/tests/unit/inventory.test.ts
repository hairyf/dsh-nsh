import { expect, test } from "bun:test";
import { catalog } from "../../../../../client/registry/catalog";
import { isPluginInstalled } from "../../../../../client/inject/activation";
import { cuaAnimationsMeta as meta } from "../../meta";
import type { Bundle, PluginRow } from "../../../../../client/shared/contracts/management";
import type { DshStore } from "../../../../../client/shared/app-store";

const moduleName = meta.packageName;
const row = { rowId: "ui-cua", entryId: "include:ui-cua", moduleName };
const entry: PluginRow = { entryId: row.entryId, moduleName, enabled: true, fiberPhase: "active" };
const parent: Bundle = {
  name: "@deepseek-ai/dsh-web-app",
  rows: [row],
  installed: false,
  enabled: true,
  availability: "installation",
  optional: false,
  removable: false,
  official: false,
};

function active(bundles: Bundle[], plugins: PluginRow[]) {
  const management = { bundles: () => catalog.inventory(bundles, plugins), plugins: () => plugins };
  return isPluginInstalled({ management } as DshStore, moduleName, meta.hostRowId, meta.embeddedIn);
}

test("the embedded Computer use card controls the feature independently of the parent bundle", () => {
  expect(catalog.market([], []).some((item) => item.name === moduleName)).toBe(false);
  const inventory = catalog.inventory([parent], [entry]);
  expect(inventory[0]).toBe(parent);
  const cards = catalog.market(inventory, []).filter((item) => item.name === moduleName);
  expect(cards).toHaveLength(1);
  expect(cards[0].installTarget).toBeUndefined();
  expect(cards[0].removable).toBe(false);
  expect(cards[0].meta?.title).toEqual(meta.title);
  expect(catalog.adapted(moduleName)).toBe(true);
  expect(active([parent], [entry])).toBe(true);
  expect(active([], [entry])).toBe(true);
});

test("a running settings service respects the Host feature switch and its own permissions", () => {
  const inventory = catalog.inventory([{ ...parent, readOnlyReason: "management-required" }], [entry], {
    writable: true, namespaces: [{ ns: "ui-cua", revision: 8, value: { enabled: false } }],
  });
  expect(inventory[1].enabled).toBe(false);
  expect(inventory[1].readOnlyReason).toBeUndefined();
  expect(active(inventory, [entry])).toBe(false);
});

test("the matching live module and its parent must both be enabled", () => {
  expect(active([parent], [])).toBe(false);
  expect(active([{ ...parent, enabled: false }], [entry])).toBe(false);
  expect(active([{ ...parent, rows: [] }], [entry])).toBe(false);
  expect(active([{ ...parent, error: { code: "load-failed" } }], [entry])).toBe(false);
  expect(active([parent], [{ ...entry, entryId: "previous" }])).toBe(false);
  expect(active([parent], [{ ...entry, moduleName: "different-module" }])).toBe(false);
  expect(active([parent], [{ ...entry, enabled: false }])).toBe(false);
  expect(active([parent], [{ ...entry, fiberPhase: "failed" }])).toBe(false);
});
