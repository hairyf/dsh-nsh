import assert from "node:assert/strict";
import { basename } from "node:path";
import test from "node:test";
import { androidPlan, verifyContents, verifySigner } from "./package.ts";
import { signingInputs } from "./sign.ts";

const env = { VERSION: "1.2.3", RUNNER_TEMP: "runner", ANDROID_HOME: "sdk" };
const plan = androidPlan(env, false);

test("the test APK needs no release environment; production requires its exact version tag", () => {
  assert.equal(plan.build, 1002004);
  assert.equal(basename(plan.test), "DSH.NSH_1.2.3.test.apk");
  assert.equal(basename(plan.signed), "DSH.NSH_1.2.3.apk");
  const tag = {
    ...env,
    GITHUB_REF: "refs/tags/v1.2.3",
    GITHUB_REF_TYPE: "tag",
    GITHUB_EVENT_NAME: "push",
  };
  for (const event of ["push", "workflow_dispatch"]) {
    assert.deepEqual(androidPlan({ ...tag, GITHUB_EVENT_NAME: event }, true), plan);
  }
  for (const changed of [
    { GITHUB_REF: "refs/tags/v1.2.4" },
    { GITHUB_REF_TYPE: "branch" },
    { GITHUB_EVENT_NAME: "pull_request" },
    { VERSION: "1.2.3\ninvalid" },
  ]) {
    assert.throws(() => androidPlan({ ...tag, ...changed }, true));
  }
  assert.throws(() => androidPlan(env, true));
  assert.throws(() => androidPlan({ ...env, VERSION: "0.1000.0" }, false));
});

const badging =
  "package: name='dev.dshnsh.app' versionCode='1002004' versionName='1.2.3'\ntargetSdkVersion:'28'";
const files = [
  "AndroidManifest.xml",
  "classes.dex",
  "assets/nsh/bundle.nshc",
  "assets/nsh/app.json",
  "assets/nsh/capabilities.json",
  ...["arm64-v8a", "x86_64"].flatMap((abi) =>
    ["nsh", "proot", "proot-loader", "talloc", "android-shmem"].map(
      (name) => `lib/${abi}/lib${name}.so`,
    ),
  ),
];
const listing = files.map((file) => `   123  1980-01-01 00:00   ${file}`).join("\n");

test("the signed APK must match the exact alpha tag, versionName and versionCode", () => {
  const alpha = {
    ...env,
    VERSION: "0.1.0-alpha.1",
    GITHUB_REF: "refs/tags/v0.1.0-alpha.1",
    GITHUB_REF_TYPE: "tag",
    GITHUB_EVENT_NAME: "push",
  };
  const release = androidPlan(alpha, true);
  assert.equal(basename(release.test), "DSH.NSH_0.1.0-alpha.1.test.apk");
  assert.equal(basename(release.signed), "DSH.NSH_0.1.0-alpha.1.apk");
  const identity =
    "package: name='dev.dshnsh.app' versionCode='1' versionName='0.1.0-alpha.1'\ntargetSdkVersion:'28'";
  verifyContents(release, identity, listing);
  assert.throws(() => verifyContents(release, identity.replace("-alpha.1", ""), listing));
  assert.throws(() => verifyContents(release, identity.replace("'1'", "'1001'"), listing));
  for (const tag of ["v0.1.0", "app-v0.1.0-alpha.1", "tui-v0.1.0-alpha.1", "app-v0.1.0-alpha.0"]) {
    assert.throws(() => androidPlan({ ...alpha, GITHUB_REF: `refs/tags/${tag}` }, true));
  }
});

test("require both native launchers and the NSH application payload", () => {
  verifyContents(plan, badging, listing);
  assert.throws(
    () =>
      verifyContents(
        plan,
        badging,
        listing + "\n1  1980-01-01 00:00   assets/runtime/arm64-v8a/dsh.tgz",
      ),
    /on demand/,
  );
  for (const file of files) {
    assert.throws(() => verifyContents(plan, badging, listing.replace(file, "other")));
    assert.throws(() =>
      verifyContents(
        plan,
        badging,
        listing.replace(`123  1980-01-01 00:00   ${file}`, `0  1980-01-01 00:00   ${file}`),
      ),
    );
  }
  assert.throws(() => verifyContents(plan, badging, `${listing}\n${listing}`));
  assert.throws(() =>
    verifyContents(plan, badging, `${listing}\n1  1980-01-01 00:00   lib/armeabi-v7a/libnsh.so`),
  );
  for (const invalid of [
    badging.replace("'28'", "'36'"),
    badging.replace("app", "host"),
    badging.replace("1002004", "1"),
    badging.replace("1.2.3", "1.2.4"),
    `${badging}\napplication-debuggable`,
  ]) {
    assert.throws(() => verifyContents(plan, invalid, listing));
  }
});

const pin = "ab".repeat(32);
const report = `Verified using v2 scheme (APK Signature Scheme v2): true
Number of signers: 1
Signer #1 certificate DN: CN=Release
Signer #1 certificate SHA-256 digest: ${pin}`;

test("require one verified signer, disallow debug for release even with a matching pin", () => {
  const debug = report.replace("CN=Release", "CN=Android Debug, O=Android, C=US");
  verifySigner(debug);
  verifySigner(report, pin);
  assert.throws(() => verifySigner(report));
  assert.throws(() => verifySigner(debug, pin));
  assert.throws(() => verifySigner(report, "00".repeat(32)));
  assert.throws(() => verifySigner(report.replace("true", "false"), pin));
  assert.throws(() => verifySigner(report.replace("signers: 1", "signers: 2"), pin));
  assert.throws(() => verifySigner(report.replace(pin, ""), pin));
});

test("require complete release configuration without echoing secret values", () => {
  const credentials = {
    ANDROID_KEYSTORE_BASE64: Buffer.from("fixture").toString("base64"),
    ANDROID_KEYSTORE_PASSWORD: "fixture-password",
    ANDROID_KEY_ALIAS: "fixture-alias",
    ANDROID_CERT_SHA256: Array(32).fill("AB").join(":"),
  };
  const inputs = signingInputs(credentials);
  assert.equal(inputs.keyPassword, inputs.password);
  assert.equal(inputs.fingerprint, pin);
  assert.equal(
    signingInputs({ ...credentials, ANDROID_KEY_PASSWORD: "other" }).keyPassword,
    "other",
  );
  for (const key of Object.keys(credentials))
    assert.throws(() => signingInputs({ ...credentials, [key]: "" }), new RegExp(key));
  assert.throws(
    () => signingInputs({ ...credentials, ANDROID_KEYSTORE_BASE64: "bad!" }),
    /Invalid keystore encoding/,
  );
  assert.throws(
    () => signingInputs({ ...credentials, ANDROID_CERT_SHA256: "bad" }),
    /certificate pin/,
  );
});
