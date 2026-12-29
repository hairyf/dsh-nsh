import assert from "node:assert/strict";
import test from "node:test";
import { plan } from "./plan.ts";
import { verify } from "./required.ts";

const docs = {
  changes: "success",
  lint: "success",
  unit: "success",
  rust: "skipped",
  nsh: "skipped",
  app: "skipped",
  tui: "skipped",
  platforms: "skipped",
  packages: "skipped",
};
test("only planned skips pass the required check", () => {
  const tasks = plan(["README.md"]);
  assert.deepEqual(verify(tasks, docs, []), []);
  for (const result of ["failure", "cancelled", "skipped", ""]) {
    assert.ok(verify(tasks, { ...docs, unit: result }, []).length);
  }
  assert.ok(verify(plan(["client/app/app.tsx"]), docs, []).length);
  assert.throws(() => verify(JSON.parse(JSON.stringify({ ...tasks, tui: undefined })), docs, []));
});

test("a reusable workflow cannot hide a missing or skipped platform or package", () => {
  const tasks = plan([".github/scripts/package-ios/package.ts"]);
  const results = {
    ...docs,
    nsh: "success",
    app: "success",
    platforms: "success",
    packages: "success",
  };
  const app = { name: "Platforms / App (iOS)", conclusion: "success" };
  const build = { name: "Packages / Mobile (iOS) / build", conclusion: "success" };
  assert.deepEqual(verify(tasks, results, [app, build]), []);
  assert.ok(verify(tasks, results, [app]).length);
  assert.ok(verify(tasks, results, [build, { ...app, conclusion: "skipped" }]).length);
});
