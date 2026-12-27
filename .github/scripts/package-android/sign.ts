import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { androidPlan, verifyApk } from "./package.ts";

export function signingInputs(env: NodeJS.ProcessEnv) {
  const encoded = env.ANDROID_KEYSTORE_BASE64?.replace(/\s/g, "");
  const alias = env.ANDROID_KEY_ALIAS;
  const password = env.ANDROID_KEYSTORE_PASSWORD;
  const fingerprint = env.ANDROID_CERT_SHA256?.replaceAll(":", "").toLowerCase();
  assert(encoded, "Missing android-release secret ANDROID_KEYSTORE_BASE64");
  assert(alias?.trim(), "Missing android-release secret ANDROID_KEY_ALIAS");
  assert(password, "Missing android-release secret ANDROID_KEYSTORE_PASSWORD");
  assert(
    fingerprint && /^[0-9a-f]{64}$/.test(fingerprint),
    "Missing or invalid android-release variable ANDROID_CERT_SHA256 (certificate pin)",
  );
  const keystore = Buffer.from(encoded, "base64");
  assert(keystore.length && keystore.toString("base64") === encoded, "Invalid keystore encoding");
  return {
    keystore,
    alias,
    password,
    keyPassword: env.ANDROID_KEY_PASSWORD || password,
    fingerprint,
  };
}

if (import.meta.main) {
  const plan = androidPlan(process.env, true);
  const signing = signingInputs(process.env);
  // Do not propagate secrets to the verification tools or put passwords in argv.
  for (const key of [
    "ANDROID_KEYSTORE_BASE64",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_PASSWORD",
  ])
    delete process.env[key];
  mkdirSync(dirname(plan.signed));
  const dir = mkdtempSync(join(plan.temp, "android-sign-"));
  try {
    const store = join(dir, "release.keystore");
    writeFileSync(store, signing.keystore, { flag: "wx", mode: 0o600 });
    const result = spawnSync(
      join(plan.tools, "apksigner"),
      [
        "sign",
        "--ks",
        store,
        "--ks-key-alias",
        signing.alias,
        "--ks-pass",
        "env:STORE_PASSWORD",
        "--key-pass",
        "env:KEY_PASSWORD",
        "--v4-signing-enabled",
        "false",
        "--out",
        plan.signed,
        plan.test,
      ],
      {
        stdio: "ignore",
        env: {
          ...process.env,
          STORE_PASSWORD: signing.password,
          KEY_PASSWORD: signing.keyPassword,
        },
      },
    );
    if (result.status !== 0) throw new Error("Android release signing failed");
  } finally {
    signing.keystore.fill(0);
    rmSync(dir, { recursive: true, force: true });
  }
  verifyApk(plan, signing.fingerprint);
}
