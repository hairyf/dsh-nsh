import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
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
  wheel: string;
  tag: string;
  digest: string;
};

const wheelVersion = readFileSync("server/dsh-version.txt", "utf8")
  .trim()
  .replace("-rc.", "rc")
  .replace("-alpha.", "a")
  .replace("-beta.", "b");

// Official Node SHASUMS256.txt and the corresponding versioned PyPI wheel digests.
const releases: Record<string, Release | undefined> = {
  "win32-x64": {
    target: "x86_64-pc-windows-msvc",
    node: "win-x64.zip",
    sha256: "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
    wheel: "08/8b/14c50463b89eb3da57555e471ed0a1051a85d4bb48da967fe6538f5c1082",
    tag: "win_amd64",
    digest: "869fa6783aaf9034771276c6550729380be4cb2414c80a53f5443f076ee1884c",
  },
  "linux-x64": {
    target: "x86_64-unknown-linux-gnu",
    node: "linux-x64.tar.gz",
    sha256: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
    wheel: "d7/8d/034bc821889eb3e968c095313e6328450337c910391fef5f91fcd2e13e57",
    tag: "manylinux_2_28_x86_64",
    digest: "3f51e90feff92d57b19ddc9a4efbd353c03fef077c4541cc7a6f51ae2c9d44a6",
  },
  "darwin-x64": {
    target: "x86_64-apple-darwin",
    node: "darwin-x64.tar.gz",
    sha256: "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
    wheel: "9d/cb/d216240164ebf6cdfd89f8439c10f8e2520eadd86f947e30baaba08cc347",
    tag: "macosx_14_0_x86_64",
    digest: "2f37eb8bbefbf6a79a3ddbe40eb0304b800b4490125d149f96c8952a8d50bd78",
  },
  "darwin-arm64": {
    target: "aarch64-apple-darwin",
    node: "darwin-arm64.tar.gz",
    sha256: "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
    wheel: "1d/6e/e0d1f82df04b39c37602639ce1bac535ac50af85ad170ebc958a3a99aaeb",
    tag: "macosx_14_0_arm64",
    digest: "cbfe724a8e6a7a1e8b414cd9e92581e6b0810669642677f08cfaf698b8708bbd",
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
await download(
  "dsh.whl",
  `https://files.pythonhosted.org/packages/${release.wheel}/deepseek_harness_runtime_bin-${wheelVersion}-py3-none-${release.tag}.whl`,
  release.digest,
);
writeFileSync(join(dir, "dsh.sha256"), release.digest);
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
