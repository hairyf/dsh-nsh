import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

type Release = {
  target: string;
  node: string;
  sha256: string;
};

const version = readFileSync("server/dsh-version.txt", "utf8").trim();

const releases: Record<string, Release | undefined> = {
  "win32-x64": {
    target: "x86_64-pc-windows-msvc",
    node: "win-x64.zip",
    sha256: "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
  },
  "linux-x64": {
    target: "x86_64-unknown-linux-gnu",
    node: "linux-x64.tar.gz",
    sha256: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
  },
  "darwin-x64": {
    target: "x86_64-apple-darwin",
    node: "darwin-x64.tar.gz",
    sha256: "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
  },
  "darwin-arm64": {
    target: "aarch64-apple-darwin",
    node: "darwin-arm64.tar.gz",
    sha256: "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  },
};

const { RUNNER_ARCH, RUNNER_TEMP, GITHUB_ENV } = process.env;
const platform = `${process.platform}-${process.arch}`;
const release = releases[platform];
if (!release || process.arch !== RUNNER_ARCH?.toLowerCase()) {
  throw new Error(`Unsupported or non-native offline platform: ${platform}`);
}
if (!RUNNER_TEMP || !GITHUB_ENV) throw new Error("Missing RUNNER_TEMP or GITHUB_ENV");
const dir = join(mkdtempSync(join(RUNNER_TEMP, "dsh-offline-")), release.target);
mkdirSync(dir);
async function download(
  name: string,
  url: string,
  digest: string,
  algorithm: "sha256" | "sha512" = "sha256",
) {
  const file = join(dir, name);
  execFileSync("curl", ["-fsS", "--retry", "3", "--max-time", "600", "-o", file, url], {
    stdio: "inherit",
  });
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest(algorithm === "sha512" ? "base64" : "hex") !== digest) {
    throw new Error(`${algorithm} mismatch for ${url}`);
  }
  console.log(`Verified ${url}`);
}

await download(
  "node.archive",
  `https://nodejs.org/dist/v24.24.0/node-v24.24.0-${release.node}`,
  release.sha256,
);
await download(
  "pnpm.tgz",
  "https://registry.npmjs.org/pnpm/-/pnpm-11.28.5.tgz",
  "SEVj0wtMKtJ8tIqpT/KzAtvOvI/2vyiBbCWJiG4UbOf3bzVPO8GkOOb16XaMMCqgpvet2CMpA81M+BQmy8FNng==",
  "sha512",
);
const runtime = join(dir, "runtime");
mkdirSync(runtime);
writeFileSync(
  join(runtime, "package.json"),
  JSON.stringify({ dependencies: { "@deepseek-ai/dsh": version } }),
);
copyFileSync("server/dsh.lock", join(runtime, "bun.lock"));
execFileSync("bun", ["install", "--frozen-lockfile", "--ignore-scripts", "--backend=copyfile"], {
  cwd: runtime,
  stdio: "inherit",
});
const entry = "node_modules/@deepseek-ai/dsh/lib/bin.js";
const actual = execFileSync(process.execPath, [entry, "--version"], {
  cwd: runtime,
  encoding: "utf8",
});
if (actual.trim() !== version) throw Error("Unexpected DSH runtime version");
// GNU tar treats a drive letter in the archive name as a remote host.
const archive = "../dsh.tgz";
execFileSync("tar", ["-czf", archive, "--exclude=.bin", "node_modules"], { cwd: runtime });
const digest = createHash("sha256");
for await (const chunk of createReadStream(join(runtime, archive))) digest.update(chunk);
writeFileSync(join(dir, "dsh.sha256"), digest.digest("hex"));
// Offline installations must use the matching offline installer on the release page.
const channel = "client/shared/app-releases.ts";
const source = readFileSync(channel, "utf8");
if (!source.includes("export const offlineBundle = false;"))
  throw Error("Expected standard release channel");
writeFileSync(
  channel,
  source.replace("export const offlineBundle = false;", "export const offlineBundle = true;"),
);
appendFileSync(GITHUB_ENV, `DSH_NSH_OFFLINE_DIR=${dir}\n`);
