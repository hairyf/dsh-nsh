import assert from "node:assert/strict";
import { test } from "node:test";
import { linuxPlan } from "./package.ts";

const alpha = "0.1.0-alpha.1";

test("Linux keeps SemVer except in NSH's Debian source and control version", () => {
  for (const [arch, machine, deb, image] of [
    ["x64", "x86_64", "amd64", "amd64"],
    ["arm64", "aarch64", "arm64", "aarch64"],
  ]) {
    for (const [version, debVersion] of [
      [alpha, "0.1.0~alpha.1"],
      ["1.2.3", "1.2.3"],
    ]) {
      const plan = linuxPlan({ VERSION: version, ARCH: arch, FLAVOR: "standard" }, machine);
      assert.equal(plan.version, version);
      assert.equal(plan.debVersion, debVersion);
      assert.equal(plan.debSource, `dsh-nsh_${debVersion}_${deb}.deb`);
      assert.equal(plan.deb, `DSH.NSH_${version}.${deb}.deb`);
      assert.equal(plan.imageSource, `DSH NSH-${machine}.AppImage`);
      assert.equal(plan.image, `DSH.NSH_${version}.${image}.AppImage`);
    }
  }
});

test("Linux offline remains x64 deb only; reject invalid alphas and cross builds", () => {
  const env = { VERSION: alpha, ARCH: "x64", FLAVOR: "offline" };
  const plan = linuxPlan(env, "x86_64");
  assert.equal(plan.debSource, "dsh-nsh_0.1.0~alpha.1_amd64.deb");
  assert.equal(plan.deb, `DSH.NSH_${alpha}.Offline.deb`);
  assert.equal(plan.image, undefined);
  assert.throws(() => linuxPlan({ ...env, ARCH: "arm64" }, "aarch64"));
  assert.throws(() => linuxPlan(env, "aarch64"));
  assert.throws(() => linuxPlan({ ...env, VERSION: "0.1.0-alpha.0" }, "x86_64"));
});
