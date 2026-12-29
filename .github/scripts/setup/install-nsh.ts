import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// GitHub release digests, also published as <archive>.sha256 alongside each archive.
const version = "0.11.1";
const digests: Readonly<Record<string, string | undefined>> = {
  "nsh-linux-arm64.tar.gz": "e5e0d2682134d42f060d3e081e18db92f96632b795269995d5ddeb85867a2e23",
  "nsh-linux-x86_64.tar.gz": "2458511b198e31e2c561a5ca4ac34bc84d0f4bcf3359eff6980d3c23385087b5",
  "nsh-macos-arm64.tar.gz": "d9256eac09a4ace10a65efadf1b0251a7bd8da655676c7fa828d42bcad7ecbbd",
  "nsh-macos-x86_64.tar.gz": "e55aea7dc651340f83a15d0a3e35955ccd40bd8e31e25bb5a3bed71bae8aa607",
  "nsh-windows-arm64.zip": "b78a87133f4de4ce191f59957b5bffda5e6de70e1ff722b3b099801c599d24d2",
  "nsh-windows-x86_64.zip": "1fd76c6694523373cdcc0e7fdc9c9c18d3e8d4e8bd88e7c925d0a51134435be6",
};

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const temp = requiredEnv("RUNNER_TEMP");
const os = requiredEnv("RUNNER_OS");
const runnerArch = requiredEnv("RUNNER_ARCH");
const githubPath = requiredEnv("GITHUB_PATH");
if (runnerArch !== "X64" && runnerArch !== "ARM64") {
  throw new Error(`Unsupported NSH architecture: ${runnerArch}`);
}
const windows = os === "Windows";
const arch = runnerArch === "X64" ? "x86_64" : "arm64";
const asset = `nsh-${os.toLowerCase()}-${arch}.${windows ? "zip" : "tar.gz"}`;
const expectedDigest = digests[asset];
if (!expectedDigest) throw new Error(`Unsupported NSH platform: ${asset}`);

if (!process.argv.includes("--cli-only")) {
  const bunArch = execFileSync("bun", ["-p", "process.arch"], { encoding: "utf8" }).trim();
  const rust = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  console.log(`Node ${process.version} (${process.arch}), Bun ${bunArch}\n${rust}`);
  if (
    process.arch !== runnerArch.toLowerCase() ||
    bunArch !== process.arch ||
    !rust.includes(`host: ${arch === "arm64" ? "aarch64" : arch}-`)
  ) {
    throw new Error(`Expected native ${runnerArch} toolchains`);
  }
}
const downloads = join(temp, "nsh-downloads");
const archive = join(downloads, asset);
if (!existsSync(archive)) {
  mkdirSync(downloads, { recursive: true });
  const url = `https://github.com/longbridge/nsh/releases/download/v${version}/${asset}`;
  execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive, url], { stdio: "inherit" });
}
const hash = createHash("sha256");
for await (const chunk of createReadStream(archive)) hash.update(chunk);
if (hash.digest("hex") !== expectedDigest) throw new Error(`SHA-256 mismatch for ${asset}`);

// Keep runtimes next to the CLI. Windows' bsdtar handles ZIP; Git Bash's tar does not.
const tar = windows ? join(requiredEnv("SystemRoot"), "System32", "tar.exe") : "tar";
execFileSync(tar, ["-xf", archive, "-C", temp], { stdio: "inherit" });
const bin = join(temp, "nsh", "bin");
const cli = join(bin, windows ? "nsh.exe" : "nsh");
const installed = execFileSync(cli, ["--version"], { encoding: "utf8" }).trim();
console.log(installed);
if (installed.split(" ")[1] !== version) throw new Error(`Expected NSH ${version}`);
appendFileSync(githubPath, `${bin}\n`);
