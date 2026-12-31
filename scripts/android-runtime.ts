// DSH Go f23b35dda runtime/build-runtime.sh: build the Linux dependency tree
// on the host. A phone should not have to run npm before its first session.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";

const root = join(import.meta.dir, "..");
const cache = join(root, ".nsh/android-runtime");
const version = readFileSync(join(root, "server/dsh-version.txt"), "utf8").trim();
const lock = readFileSync(join(root, "server/dsh.lock"));
export const node = "24.24.0";
export const pnpm = "11.28.5";
export const pnpmDigest =
  "SEVj0wtMKtJ8tIqpT/KzAtvOvI/2vyiBbCWJiG4UbOf3bzVPO8GkOOb16XaMMCqgpvet2CMpA81M+BQmy8FNng==";
export const targets = {
  "arm64-v8a": {
    cpu: "arm64",
    machine: 183,
    node: "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
    ubuntu: "ubuntu-base-24.04.5-base-arm64.tar.gz",
    sha256: "a91d5a93010193712d346d761372b7c9db6dfcf093893161c64ca107f05914f2",
  },
  x86_64: {
    cpu: "x64",
    machine: 62,
    node: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
    ubuntu: "ubuntu-base-24.04.5-base-amd64.tar.gz",
    sha256: "e77b6f10c2590cef872b33ee9f635a0e3fd1f57fb074c0e52b5c7f56147a0c86",
  },
} as const;
type Abi = keyof typeof targets;

type Algorithm = "sha256" | "sha512";
function digest(file: string, algorithm: Algorithm = "sha256") {
  return createHash(algorithm)
    .update(readFileSync(file))
    .digest(algorithm === "sha512" ? "base64" : "hex");
}

function download(path: string, expected: string, urls: string[], algorithm: Algorithm = "sha256") {
  if (existsSync(path) && digest(path, algorithm) === expected) return;
  const temp = path + "." + randomUUID();
  try {
    for (const url of urls) {
      console.log("Downloading", url);
      const result = Bun.spawnSync(
        [
          "curl",
          "-fsSL",
          "--retry",
          "2",
          "--connect-timeout",
          "15",
          "--max-time",
          "300",
          "-o",
          temp,
          url,
        ],
        { stderr: "inherit" },
      );
      if (!result.success) continue;
      assert.equal(digest(temp, algorithm), expected, "Wrong digest for " + url);
      renameSync(temp, path);
      return;
    }
    throw Error("Cannot download " + path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Bun's cross-platform install still includes both C libraries and packages
// with multiple prebuilds. Keep the glibc variant and omit desktop binaries.
export function includeFile(name: string, cpu: string) {
  if (/\/(\.bin|musl|musl_\w+|conpty)\//.test(name)) return false;
  if (/\.(?:map|d\.[cm]?ts|tsbuildinfo|dll|exe|pdb|dylib)$/i.test(name)) return false;
  if (/\/(@img\/sharp[^/]*-linuxmusl-|node-addon-require-builtin-linux-\w+-musl\/)/.test(name))
    return false;
  // Keep the JS wrapper, but skip the optional desktop office distribution.
  if (name.includes("/@deepseek-ai/libreoffice-kit-")) return false;
  const prebuild = name.match(/\/prebuilds\/([^/]+)\//);
  return !prebuild || prebuild[1] === "linux-" + cpu;
}

function buildDsh(abi: Abi, dir: string, stage: string) {
  const { cpu, machine } = targets[abi];
  const archive = join(dir, "dsh.tgz");
  const stamp = join(dir, "dsh.inputs");
  const key = createHash("sha256")
    .update(abi)
    .update(lock)
    .update(version)
    .update(Bun.version)
    .update(readFileSync(import.meta.path))
    .digest("hex");
  if (
    existsSync(stamp) &&
    existsSync(archive) &&
    readFileSync(stamp, "utf8") === key + digest(archive)
  )
    return;

  const cwd = join(stage, abi);
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ dependencies: { "@deepseek-ai/dsh": version } }),
  );
  writeFileSync(join(cwd, "bun.lock"), lock);
  execFileSync(
    process.execPath,
    [
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--backend=copyfile",
      "--linker=hoisted",
      "--os=linux",
      "--cpu=" + cpu,
    ],
    { cwd, stdio: "inherit" },
  );
  const entry = "node_modules/@deepseek-ai/dsh/lib/bin.js";
  const pkg = JSON.parse(
    readFileSync(join(cwd, "node_modules/@deepseek-ai/dsh/package.json"), "utf8"),
  );
  assert.equal(pkg.version, version);
  const paths = [...new Bun.Glob("node_modules/**/*").scanSync({ cwd, dot: true, onlyFiles: true })]
    .map((name) => name.replaceAll(sep, "/"))
    .filter((name) => includeFile(name, cpu))
    .sort();
  assert(paths.includes(entry));
  const addons = paths.filter((name) => name.endsWith(".node"));
  for (const required of [
    "@deepseek-ai/node-addon-system-linux-" + cpu + "/bin/glibc/system.node",
    "node-addon-require-builtin-linux-" + cpu + "-gnu/prebuilt/",
    "node-pty/prebuilds/linux-" + cpu + "/pty.node",
    "@img/sharp-linux-" + cpu + "/lib/",
    "sherpa-onnx-linux-" + cpu + "/sherpa-onnx.node",
    "@koromix/koffi-linux-" + cpu + "/linux_" + cpu + "/koffi.node",
  ]) {
    assert(
      addons.some((path) => path.startsWith("node_modules/" + required)),
      "Missing " + required,
    );
  }
  for (const path of addons) {
    const elf = readFileSync(join(cwd, path));
    assert(
      elf.readUInt32BE() === 0x7f454c46 && elf.readUInt16LE(18) === machine,
      "Wrong native addon: " + path,
    );
  }
  // NUL-separated regular files work with both Windows bsdtar and GNU tar.
  console.log("Packing DSH", version, abi, paths.length, "files");
  execFileSync("tar", ["-czf", "dsh.tgz", "--null", "-T", "-"], {
    cwd,
    input: paths.join("\0") + "\0",
  });
  renameSync(join(cwd, "dsh.tgz"), archive);
  writeFileSync(stamp, key + digest(archive));
}

function prepare(abis: Abi[], stage: string) {
  const assets = join(stage, "assets/runtime");
  mkdirSync(assets, { recursive: true });
  const manager = join(cache, "pnpm.tgz");
  download(
    manager,
    pnpmDigest,
    ["https://registry.npmjs.org/pnpm/-/pnpm-" + pnpm + ".tgz"],
    "sha512",
  );
  copyFileSync(manager, join(assets, "pnpm.tgz"));
  for (const abi of abis) {
    const spec = targets[abi];
    const dir = join(cache, abi);
    const dest = join(assets, abi);
    mkdirSync(dir, { recursive: true });
    mkdirSync(dest);
    const dist = "/v" + node + "/node-v" + node + "-linux-" + spec.cpu + ".tar.gz";
    download(join(dir, "node.tar.gz"), spec.node, [
      "https://nodejs.org/dist" + dist,
      "https://npmmirror.com/mirrors/node" + dist,
    ]);
    const base = "/ubuntu-base/releases/24.04/release/" + spec.ubuntu;
    download(join(dir, "ubuntu.tar.gz"), spec.sha256, [
      "https://cdimage.ubuntu.com" + base,
      "https://mirrors.tuna.tsinghua.edu.cn/ubuntu-cdimage" + base,
    ]);
    buildDsh(abi, dir, stage);
    for (const name of ["node.tar.gz", "ubuntu.tar.gz", "dsh.tgz"])
      copyFileSync(join(dir, name), join(dest, name));
    writeFileSync(join(dest, "dsh.sha256"), digest(join(dest, "dsh.tgz")));
  }
  writeFileSync(join(stage, "AndroidManifest.xml"), '<manifest package="dev.dshnsh.runtime"/>');
  const jar = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "jar") : "jar";
  const aar = "android-runtime.aar";
  execFileSync(
    jar,
    [
      "--create",
      "--file",
      aar,
      "--no-compress",
      "--no-manifest",
      "--date=2026-01-01T00:00:00Z",
      "AndroidManifest.xml",
      "assets",
    ],
    { cwd: stage },
  );
  renameSync(join(stage, aar), join(root, ".nsh", aar));
  console.log("Prepared .nsh/" + aar, abis);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const abis = args.length ? [...new Set(args)] : Object.keys(targets);
  for (const abi of abis) assert(Object.hasOwn(targets, abi), "Unsupported ABI: " + abi);
  mkdirSync(cache, { recursive: true });
  const stage = mkdtempSync(join(cache, "stage-"));
  try {
    prepare(abis as Abi[], stage);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
