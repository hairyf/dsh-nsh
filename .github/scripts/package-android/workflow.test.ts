import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

// Use the YAML parser in the project's pinned Bun toolchain; don't evaluate workflow expressions.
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
const android = workflow("build-android");
const trial = workflow("build-test-android");
const names = [
  "ANDROID_KEYSTORE_BASE64",
  "ANDROID_KEYSTORE_PASSWORD",
  "ANDROID_KEY_ALIAS",
  "ANDROID_KEY_PASSWORD",
];
const mappings = Object.fromEntries(names.map((name) => [name, `\${{ secrets.${name} }}`]));

test("both release entry points forward only the named environment secrets at every call", () => {
  assert.equal(desktop.jobs.android.uses, "./.github/workflows/build-android.yml");
  assert.equal(mobile.jobs.android.uses, "./.github/workflows/build-android.yml");
  assert.equal(mobile.jobs.android.with.release, true);
  assert.equal(mobile.jobs.android.if, "inputs.platform != 'ios'");
  assert.ok(mobile.on.workflow_dispatch.inputs.platform.options.includes("android"));
  for (const [caller, callee, target] of [
    [desktop, android, "android"],
    [mobile, android, "android"],
  ]) {
    assert.deepEqual(caller.jobs[target].secrets, mappings);
    const declared = callee.on.workflow_call.secrets;
    assert.deepEqual(Object.keys(declared).sort(), [...names].sort());
    for (const name of names) {
      assert.equal(declared[name].required, callee === mobile && name !== "ANDROID_KEY_PASSWORD");
    }
    for (const [job, spec] of Object.entries(caller.jobs)) {
      if (job !== target) assert.doesNotMatch(JSON.stringify(spec), /ANDROID_KEY|android-release/);
    }
  }
});

test("only the isolated release signing step reads the Android credentials and certificate pin", () => {
  assert.equal(trial.jobs.android.with.release, false);
  assert.doesNotMatch(JSON.stringify(trial), /\bsecrets\b|android-release/);
  assert.doesNotMatch(
    JSON.stringify([android.env, android.jobs.build]),
    /\bsecrets\b|android-release/,
  );
  const { steps, ...sign } = android.jobs.sign;
  assert.equal(sign.needs, "build");
  assert.equal(sign.environment, "android-release");
  assert.match(sign.if, /inputs[.]release &&/);
  assert.ok(sign.if.includes("inputs.sha != '' && github.ref == 'refs/heads/main'"));
  assert.ok(
    sign.if.includes("!inputs.sha && github.ref == format('refs/tags/v{0}', inputs.version)"),
  );
  const guard = steps.findIndex((step: { run?: string }) => step.run?.includes("draft.ts verify"));
  assert.ok(
    guard >= 0 &&
      guard < steps.findIndex((step: { run?: string }) => step.run?.includes("sign.ts")),
  );
  assert.equal(desktop.jobs.android.with.sha, "${{ needs.prepare.outputs.sha }}");
  assert.doesNotMatch(JSON.stringify(sign), /\bsecrets\b/);
  const allowed = steps.filter(
    (step: { run?: string }) => step.run === "node .github/scripts/package-android/sign.ts",
  );
  assert.equal(allowed.length, 1);
  assert.deepEqual(allowed[0].env, {
    ...mappings,
    ANDROID_CERT_SHA256: "${{ vars.ANDROID_CERT_SHA256 }}",
  });
  for (const step of steps) {
    if (step !== allowed[0]) assert.doesNotMatch(JSON.stringify(step), /\bsecrets\b/);
  }
});
