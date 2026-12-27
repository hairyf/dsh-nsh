import assert from "node:assert/strict";
import { test } from "node:test";
import { macPlan } from "./package.ts";

const alpha = "0.1.0-alpha.1";

test("DMGs retain the release version while the signed app uses a numeric version", () => {
  for (const [arch, machine, suffix] of [
    ["x64", "x86_64", "x64"],
    ["arm64", "arm64", "aarch64"],
  ]) {
    for (const [version, bundle] of [
      [alpha, "0.1.0"],
      ["1.2.3", "1.2.3"],
    ]) {
      for (const flavor of ["standard", "offline"]) {
        const plan = macPlan({ VERSION: version, ARCH: arch, FLAVOR: flavor }, machine);
        assert.equal(plan.machine, machine);
        assert.equal(plan.bundleVersion, bundle);
        const prefix = flavor === "offline" ? "Offline." : "";
        assert.equal(plan.dmg, `DSH.NSH_${version}.${prefix}${suffix}.dmg`);
      }
    }
  }
});

test("macOS rejects unsupported prereleases, flavors and cross builds", () => {
  const env = { VERSION: alpha, ARCH: "arm64", FLAVOR: "standard" };
  assert.throws(() => macPlan({ ...env, VERSION: "0.1.0-alpha.2" }, "arm64"));
  assert.throws(() => macPlan({ ...env, FLAVOR: "beta" }, "arm64"));
  assert.throws(() => macPlan(env, "x86_64"));
});
