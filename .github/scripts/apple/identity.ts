import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export type Kind = "Developer ID Application" | "Apple Distribution";
export type Identity = { team: string; hash: string };

export function selectIdentity(
  kind: Kind,
  team: string,
  listing: string,
  fingerprint?: string,
): Identity {
  assert(/^[A-Z0-9]{10}$/.test(team), "Expected a ten-character APPLE_TEAM_ID");
  const matches = new Set<string>();
  for (const line of listing.split("\n")) {
    const match = line.match(/^\s*\d+\) ([0-9A-F]{40}) "([^"]+)"\s*$/);
    if (!match || !match[2].startsWith(kind + ": ") || !match[2].endsWith(" (" + team + ")"))
      continue;
    if (fingerprint && match[1] !== fingerprint.toUpperCase()) continue;
    matches.add(match[1]);
  }
  assert.equal(
    matches.size,
    1,
    "Expected one valid " +
      kind +
      " identity for the selected team. Check the keychain and certificate fingerprint.",
  );
  return { team, hash: [...matches][0] };
}

export function signingIdentity(kind: Kind): Identity {
  const listing = execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], {
    encoding: "utf8",
  });
  return selectIdentity(
    kind,
    process.env.APPLE_TEAM_ID ?? "",
    listing,
    process.env.APPLE_SIGNING_SHA1,
  );
}

export function verifySignature(path: string, identity: Identity) {
  // A leading "=" tells codesign to parse an inline requirement rather than a file path.
  const requirement = 'anchor apple generic and certificate leaf = H"' + identity.hash + '"';
  execFileSync("codesign", ["--verify", "--strict", "--verbose=2", "-R=" + requirement, path], {
    stdio: "inherit",
  });
}

export function writeEntitlements(
  dir: string,
  values: Record<string, unknown>,
  name = "entitlements.plist",
) {
  const path = join(dir, name);
  const plist = execFileSync("plutil", ["-convert", "xml1", "-o", "-", "-"], {
    input: JSON.stringify(values),
  });
  writeFileSync(path, plist, { mode: 0o600, flag: "wx" });
  return path;
}

// Keep signing configuration outside the environment of NSH, Cargo and build scripts.
export function buildEnvironment(env: NodeJS.ProcessEnv) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key]) =>
        !key.startsWith("APPLE_") &&
        !key.startsWith("APP_STORE_CONNECT_") &&
        key !== "IOS_DISTRIBUTION_CERTIFICATE" &&
        key !== "IOS_DISTRIBUTION_CERTIFICATE_PASSWORD" &&
        key !== "IOS_PROVISIONING_PROFILE" &&
        key !== "IOS_ACTIVITIES_PROVISIONING_PROFILE" &&
        key !== "IOS_USES_NON_EXEMPT_ENCRYPTION",
    ),
  );
}
