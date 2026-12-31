import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

function workflow(name: string) {
  return JSON.parse(
    execFileSync(
      "bun",
      ["-e", "console.log(JSON.stringify(Bun.YAML.parse(await Bun.stdin.text())))"],
      {
        input: readFileSync(new URL(`../../workflows/${name}.yml`, import.meta.url)),
        encoding: "utf8",
      },
    ),
  );
}

const desktop = workflow("release");
const mobile = workflow("release-mobile");
const offline = workflow("release-offline");
const buildIos = workflow("build-ios");
const signMacos = workflow("sign-macos");
const testflight = workflow("release-testflight");
const trial = workflow("packages");
const ci = workflow("ci");

const macSecrets = [
  "APPLE_TEAM_ID",
  "APPLE_CERTIFICATE",
  "APPLE_CERTIFICATE_PASSWORD",
  "APP_STORE_CONNECT_API_KEY",
  "APP_STORE_CONNECT_KEY_ID",
  "APP_STORE_CONNECT_ISSUER_ID",
];
const iosSecrets = [
  "APPLE_TEAM_ID",
  "IOS_DISTRIBUTION_CERTIFICATE",
  "IOS_DISTRIBUTION_CERTIFICATE_PASSWORD",
  "IOS_PROVISIONING_PROFILE",
  "IOS_ACTIVITIES_PROVISIONING_PROFILE",
  "APP_STORE_CONNECT_API_KEY",
  "APP_STORE_CONNECT_KEY_ID",
  "APP_STORE_CONNECT_ISSUER_ID",
];

const mapSecrets = (names: string[]) =>
  Object.fromEntries(names.map((name) => [name, `\${{ secrets.${name} }}`]));

test("PR, trial packages, and unsigned iOS build jobs never reference Apple signing secrets", () => {
  for (const wf of [ci, trial, buildIos]) {
    assert.doesNotMatch(
      JSON.stringify(wf),
      /APPLE_CERTIFICATE|IOS_DISTRIBUTION|IOS_PROVISIONING|IOS_ACTIVITIES_PROVISIONING|APP_STORE_CONNECT/,
    );
  }
  assert.equal(buildIos.jobs.build["runs-on"], "macos-26");
  assert.doesNotMatch(
    JSON.stringify([desktop.jobs.native, desktop.jobs.collect, desktop.jobs.ios]),
    /APPLE_|IOS_DISTRIBUTION|IOS_PROVISIONING|APP_STORE_CONNECT/,
  );
  assert.doesNotMatch(
    JSON.stringify(testflight.jobs.build),
    /\bsecrets\b|APPLE_|IOS_DISTRIBUTION|IOS_PROVISIONING|APP_STORE_CONNECT/,
  );
});

test("release entry points gate Apple CI behind variables and forward only named secrets", () => {
  assert.equal(desktop.jobs["sign-macos"].uses, "./.github/workflows/sign-macos.yml");
  assert.match(desktop.jobs["sign-macos"].if, /vars\.APPLE_SIGNING_ENABLED == 'true'/);
  assert.deepEqual(desktop.jobs["sign-macos"].secrets, mapSecrets(macSecrets));

  assert.equal(offline.jobs["macos-sign"].uses, "./.github/workflows/sign-macos.yml");
  assert.match(offline.jobs["macos-sign"].if, /vars\.APPLE_SIGNING_ENABLED == 'true'/);
  assert.deepEqual(offline.jobs["macos-sign"].secrets, mapSecrets(macSecrets));

  for (const caller of [desktop, mobile]) {
    assert.equal(caller.jobs.testflight.uses, "./.github/workflows/release-testflight.yml");
    assert.match(caller.jobs.testflight.if, /vars\.IOS_TESTFLIGHT_ENABLED == 'true'/);
    assert.deepEqual(caller.jobs.testflight.permissions, { contents: "read", actions: "read" });
    assert.deepEqual(caller.jobs.testflight.secrets, mapSecrets(iosSecrets));
  }

  assert.deepEqual(Object.keys(signMacos.on.workflow_call.secrets).sort(), [...macSecrets].sort());
  assert.deepEqual(Object.keys(testflight.on.workflow_call.secrets).sort(), [...iosSecrets].sort());
});

test("only the temporary keychain install steps read Apple signing secrets and cleanup always runs", () => {
  for (const [job, names] of [
    [signMacos.jobs.sign, macSecrets],
    [testflight.jobs.publish, iosSecrets],
  ] as const) {
    assert.match(job.if, /github\.repository == 'hairyf\/dsh-nsh'/);
    const steps: Array<{ run?: string; env?: Record<string, string>; if?: string }> = job.steps;
    const installIdx = steps.findIndex((step) => step.run?.includes("keychain.ts install"));
    const guardIdx = steps.findIndex((step) => step.run?.includes("draft.ts verify"));
    const cleanup = steps.find((step) => step.run?.includes("keychain.ts cleanup"));
    assert.ok(guardIdx >= 0 && installIdx > guardIdx, "Guard must run before keychain install");
    assert.ok(cleanup && cleanup.if === "always()", "Keychain cleanup must run with if: always()");
    assert.deepEqual(steps[installIdx].env, mapSecrets([...names]));
    for (let i = 0; i < steps.length; i++) {
      if (i !== installIdx) assert.doesNotMatch(JSON.stringify(steps[i]), /\bsecrets\b/);
    }
  }
});
