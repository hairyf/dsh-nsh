import assert from "node:assert/strict";
import { test } from "node:test";
import { windowsVersions } from "./version.ts";

test("only the first preview uses a distinct, lower WiX version", () => {
  assert.deepEqual(windowsVersions("0.1.0-alpha.1"), {
    version: "0.1.0-alpha.1",
    installerVersion: "0.0.1",
  });
  for (const version of ["0.1.0", "1.2.3", "255.255.65535"]) {
    assert.deepEqual(windowsVersions(version), { version, installerVersion: version });
  }
});

test("Windows rejects other previews and versions outside MSI bounds", () => {
  for (const invalid of [
    undefined,
    "0.1.0-alpha.2",
    "0.2.0-alpha.1",
    "256.0.0",
    "0.256.0",
    "0.0.65536",
  ]) {
    assert.throws(() => windowsVersions(invalid));
  }
});
