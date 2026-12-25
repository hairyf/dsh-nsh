import assert from "node:assert/strict";
import { test } from "bun:test";
import { reviewInstall } from "../../apps/tui/pages/plugin-inspection.ts";

const pkg = { status: "accepted", kind: "registry", name: "@example/tools", version: "1.2.3", registry: "https://registry.npmjs.org", bundle: true };
test("registry review pins the inspected version without promoting a typed spec to catalog trust", () => {
  const review = reviewInstall("@example/tools@latest", pkg);
  assert.equal(review.spec, "@example/tools@1.2.3");
  assert.equal(review.fromCatalog, false);
  assert.equal(review.registry, pkg.registry);
  assert.equal(reviewInstall("@example/tools@1.2.3", pkg, pkg).fromCatalog, true);
  assert.equal(reviewInstall("@example/tools", pkg, { ...pkg, version: "1.2.4" }), null);
});
test("refusals, unknown or misleading sources and invalid manifests do not reach confirmation", () => {
  for (const change of [{ status: "refused" }, { kind: "other" }, { name: "fake\u202e" }, { bundle: false }, { version: "" }]) {
    assert.equal(reviewInstall("pkg", { ...pkg, ...change }), null);
  }
  const path = { ...pkg, kind: "path" };
  assert.equal(reviewInstall("./local", path, pkg), null);
  assert.equal(reviewInstall("./local", path).spec, "./local");
  assert.equal(reviewInstall("./bad\npath", path), null);
});
