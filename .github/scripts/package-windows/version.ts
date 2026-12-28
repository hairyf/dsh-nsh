import assert from "node:assert/strict";
import { appVersion } from "../release/version.ts";

export function windowsVersions(value: unknown) {
  const version = appVersion(value);
  const installerVersion = version.includes("-alpha.")
    ? "0.0." + version.split(".").at(-1)
    : version;
  // MSI compares only these three fields, with 8, 8 and 16 bits respectively.
  const [major, minor, patch] = installerVersion.split(".").map(Number);
  assert(major <= 255 && minor <= 255 && patch <= 65535, "Maximum MSI version is 255.255.65535");
  return { version, installerVersion };
}
