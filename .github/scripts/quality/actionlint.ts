import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The verify job uses a Linux x64 runner. Verify before extracting the executable.
const version = "1.7.12";
const sha256 = "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8";
const url = `https://github.com/rhysd/actionlint/releases/download/v${version}/actionlint_${version}_linux_amd64.tar.gz`;
const dir = process.env.RUNNER_TEMP;
if (!dir) throw new Error("Missing RUNNER_TEMP");
const archive = join(dir, "actionlint.tar.gz");
execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive, url], { stdio: "inherit" });
if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== sha256) {
  throw new Error(`SHA-256 mismatch for actionlint ${version}`);
}
execFileSync("tar", ["-xzf", archive, "-C", dir, "actionlint"], { stdio: "inherit" });
execFileSync(join(dir, "actionlint"), { stdio: "inherit" });
