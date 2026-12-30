import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import {
  signingIdentity,
  verifySignature,
  writeEntitlements,
  type Identity,
} from "../apple/identity.ts";

export function notaryCredentials(env: NodeJS.ProcessEnv) {
  const {
    APPLE_NOTARY_PROFILE: profile,
    APPLE_API_KEY: key,
    APPLE_API_KEY_ID: id,
    APPLE_API_ISSUER: issuer,
  } = env;
  if (profile) return ["--keychain-profile", profile];
  assert(
    key && id && issuer,
    "Set APPLE_NOTARY_PROFILE or APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER",
  );
  return ["--key", key, "--key-id", id, "--issuer", issuer];
}

export function macSigning() {
  return {
    identity: signingIdentity("Developer ID Application"),
    credentials: notaryCredentials(process.env),
  };
}

export function signMac(path: string, identity: Identity, app: boolean) {
  // Hardened runtime requires audio input for voice transcription.
  const options = app
    ? [
        "--options",
        "runtime",
        "--entitlements",
        writeEntitlements(dirname(path), { "com.apple.security.device.audio-input": true }),
      ]
    : [];
  execFileSync("codesign", ["--force", "--sign", identity.hash, "--timestamp", ...options, path], {
    stdio: "inherit",
  });
  verifySignature(path, identity);
}

export function notarize(path: string, upload: string, credentials: string[]) {
  const result = JSON.parse(
    execFileSync(
      "xcrun",
      [
        "notarytool",
        "submit",
        upload,
        ...credentials,
        "--wait",
        "--timeout",
        "20m",
        "--output-format",
        "json",
      ],
      { encoding: "utf8", timeout: 1500000 },
    ),
  );
  console.log("Apple notarization", result.id, result.status);
  assert.equal(
    result.status,
    "Accepted",
    "Apple did not accept the submission. Check notarytool log for " + result.id,
  );
  for (const command of ["staple", "validate"]) {
    execFileSync("xcrun", ["stapler", command, path], { stdio: "inherit", timeout: 180000 });
  }
}
