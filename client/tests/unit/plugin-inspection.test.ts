import assert from "node:assert/strict";
import { test } from "bun:test";
import { githubRecovery, normalizeRegistry, offeredRegistries, reviewInstall } from "../../shared/plugin-inspection.ts";

test("registry choices preserve host priority, deduplicate the resolved default and reject credentials", () => {
  const npm = "https://registry.npmjs.org/", mirror = "https://registry.npmmirror.com/";
  assert.deepEqual(offeredRegistries({ registry: npm, fallbackRegistries: [mirror, npm], resolved: npm }), [npm, mirror]);
  assert.deepEqual(offeredRegistries({ registry: mirror, fallbackRegistries: [npm] }), [mirror, npm, ""]);
  assert.deepEqual(offeredRegistries(null), [""]);
  assert.equal(normalizeRegistry("https://REGISTRY.NPMJS.ORG"), npm);
  for (const raw of ["file:///path", "https://user:password@example.invalid", "https://example.invalid/?token=test"]) assert.equal(normalizeRegistry(raw), undefined);
});

const pkg = { status: "accepted", kind: "registry", name: "@example/tools", version: "1.2.3", registry: "https://registry.npmjs.org", bundle: true };
test("registry review pins the inspected version without promoting a typed spec to catalog trust", () => {
  const review = reviewInstall("@example/tools@latest", pkg);
  assert.equal(review.spec, "@example/tools@1.2.3");
  assert.equal(review.fromCatalog, false);
  assert.equal(review.registry, pkg.registry);
  assert.equal(reviewInstall("@example/tools@1.2.3", pkg, pkg).fromCatalog, true);
  assert.equal(reviewInstall("@example/tools", pkg, { ...pkg, version: "1.2.4" }), null);
});
test("unversioned adapter entries require the selected name and pin the inspected bundle", () => {
  const catalog = { name: "example", version: "" };
  const inspected = { ...pkg, name: catalog.name, version: "0.4.16-alpha.14", registry: null };
  const review = reviewInstall(catalog.name, inspected, catalog);
  assert.equal(review?.spec, "example@0.4.16-alpha.14");
  assert.equal(review?.fromCatalog, true);
  assert.equal(reviewInstall(catalog.name, { ...inspected, name: "other" }, catalog), null);
  assert.equal(reviewInstall(catalog.name, { ...inspected, bundle: null }, catalog), null);
  assert.equal(reviewInstall("example@0.4.15", inspected, catalog), null);
});

test("registry names match the host package grammar and length limit", () => {
  for (const name of ["@a~b/c~d", "x".repeat(214)]) {
    assert.equal(reviewInstall(name, { ...pkg, name })?.spec, `${name}@1.2.3`);
  }
  for (const name of ["A", "_pkg", ".pkg", "-pkg", "@_scope/pkg", "@scope/-pkg", "x".repeat(215)]) {
    assert.equal(reviewInstall(name, { ...pkg, name }), null);
  }
});

test("mirror recovery is limited to manual GitHub host network and timeout failures", () => {
  const item = reviewInstall("git+https://github.com/example/example", { ...pkg, kind: "git", host: "github.com" });
  const network = { failedAt: "spec-host", packageResult: { kind: "network" } };
  assert.equal(githubRecovery(item, network), true);
  assert.equal(githubRecovery(item, { ...network, packageResult: { kind: "timeout" } }), true);
  assert.equal(githubRecovery({ ...item, host: "notgithub.com" }, network), false);
  assert.equal(githubRecovery({ ...item, fromCatalog: true }, network), false);
  assert.equal(githubRecovery(item, { ...network, failedAt: "registry" }), false);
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
