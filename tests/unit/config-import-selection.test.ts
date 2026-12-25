import { expect, test } from "bun:test";
import type { ConfigPreview } from "../../shared/contracts/config-import";
import { applyParams, selectDefaults, toggleSelection } from "../../components/native/config-import-selection";

const plan: ConfigPreview = {
  revision: "rev", skipped: 2, unchanged: 3,
  changes: [
    { kind: "setting", id: "settings:minimal", label: "minimal", before: false, after: true },
    { kind: "channel", id: "channel:new", label: "new", before: null, after: "https://example.invalid" },
  ],
};
test("only settings default on; channels require explicit selection", () => {
  const defaults = selectDefaults(plan);
  expect(defaults).toEqual(["settings:minimal"]);
  const ids = toggleSelection(toggleSelection(defaults, "channel:new"), "settings:minimal");
  expect(applyParams("code", plan, ids)).toEqual({ code: "code", revision: "rev", selected: ["channel:new"] });
  expect(defaults).toEqual(["settings:minimal"]);
});
test("reject absent preview, empty, duplicate or unknown selections", () => {
  expect(applyParams("code", null, ["settings:minimal"])).toBeNull();
  for (const ids of [[], ["channel:new", "channel:new"], ["settings:safeMode"]]) {
    expect(applyParams("code", plan, ids)).toBeNull();
  }
});
