import assert from "node:assert/strict";
import { appVersion } from "../release/version.ts";

export function windowsVersions(value: unknown) {
  const version = appVersion(value);
  // No previous Windows release: reserve 0.0.1 for this first preview so both
  // MSI and Burn will upgrade it to 0.1.0. Keep the full version for NSH and filenames.
  const installerVersion = version === "0.1.0-alpha.1" ? "0.0.1" : version;
  // MSI compares only these three fields, with 8, 8 and 16 bits respectively.
  const [major, minor, patch] = installerVersion.split(".").map(Number);
  assert(major <= 255 && minor <= 255 && patch <= 65535, "Maximum MSI version is 255.255.65535");
  return { version, installerVersion };
}
