import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

// GitHub release digests, also published as <archive>.sha256 alongside each archive.
const version = "0.11.0";
const digests: Readonly<Record<string, string | undefined>> = {
  "nsh-linux-arm64.tar.gz": "c2b75bdb91ee7eb65af74b26f2a74f7e446e73c6675ef7db9666caea1b7040de",
  "nsh-linux-x86_64.tar.gz": "518c8536ce9c4bbcf47b5827af70404027a2bb7d287c05f1537d0dbbdd4dc287",
  "nsh-macos-arm64.tar.gz": "0a226c02f5fed9f2259394f8aabd0ffb5bbdbdf226711ea4be429639ca91761c",
  "nsh-macos-x86_64.tar.gz": "dea350654299c81bfbaf2bfbad4a9bbc870e565da49b327f8e489cd38c0370b2",
  "nsh-windows-arm64.zip": "425ea7ea32e07f5eeb23071ad9d3536fe89c641dca3e382cf2bea0f8783706ed",
  "nsh-windows-x86_64.zip": "3872f4cb9644823488c3324f5f98fb683cda577813d0f3163d3d110a228822f6",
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
