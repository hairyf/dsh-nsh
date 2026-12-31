// DSH Go f23b35dda, runtime/build-runtime.sh: bundle Termux's launcher and
// loader so Android installs them in nativeLibraryDir alongside libnsh.so.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const proot = {
  version: "5.1.107.106",
  aarch64: "0ac16044ed235e085e9f18ad834ae96220ef46d60a81449b60a65aa18de7c5fa",
  x86_64: "e7d830fac451b3af5de9b86fb1aa593d6b63cd3c31794b794342f80347e60dfc",
  source: "e2c0731f03a8b8812217dd51a08e3cb88586ce96d461d1fd2789050509403cda",
};
// Termux removes older versions from its rolling repository. Keep the next
// release pinned as a unit, so both ABIs and COPYING use the same tag.
const successor = {
  version: "5.1.107.107",
  aarch64: "5436ecca1fa271ec1dfb8e48dd5df9bd2a6eba4e29c7f5066a07bddc7906beb3",
  x86_64: "0a50677953d87827cd24dc7c049496dc5fdd823656096cac74630b2a7ca32f93",
  source: "a5281b98fc3780547bcc41aae3e620cff4be81126e1a11d1dab286b225e01ee0",
};
const talloc = {
  version: "2.6.0",
  aarch64: "9e1a28ccd53d96cf3f45ee51275f006f642cada4ee551dc38a1a96d4978d753d",
  x86_64: "55769ac31bb6ff4ac4ef3df9e12d4d78a48ac788047d3b45581bdcf577c93fff",
};
const shmem = {
  version: "0.7",
  aarch64: "0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6",
  x86_64: "ffa9e4c87467b158b148d0ff92dda796aa038276c2075af3269cdcdb06f25797",
};
const abis = { aarch64: "arm64-v8a", x86_64: "x86_64" } as const;
const output = join(import.meta.dir, "../.nsh");
const cache = join(output, "android-proot");
const jar = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "jar") : "jar";

class PackageUnavailable extends Error {}

async function download(name: string, digest: string, urls: string[]) {
  const path = join(cache, name);
  const valid = (data: Uint8Array) => createHash("sha256").update(data).digest("hex") === digest;
  if (await Bun.file(path).exists()) {
    const bytes = readFileSync(path);
    if (valid(bytes)) return bytes;
  }
  for (const url of urls) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (!response?.ok) continue;
    const bytes = Buffer.from(await response.arrayBuffer());
    assert(valid(bytes), `SHA-256 mismatch for ${name}`);
    const tmp = `${path}.${randomUUID()}`;
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
    return bytes;
  }
  throw new PackageUnavailable(`Could not download ${name}`);
}

async function deb(pool: string, pin: typeof talloc, arch: keyof typeof abis) {
  const name = `${pool.split("/")[1]}_${pin.version}_${arch}.deb`;
  const path = `apt/termux-main/pool/main/${pool}/${name}`;
  const bytes = await download(name, pin[arch], [
    `https://mirrors.tuna.tsinghua.edu.cn/termux/${path}`,
    `https://packages.termux.dev/${path}`,
  ]);
  // The last ar member in all pinned .debs is data.tar.xz. Only request
  // ordinary files on stdout, never extract the package's absolute symlinks.
  const header = bytes.indexOf("data.tar.xz/");
  assert(header >= 8 && bytes.toString("ascii", 0, 8) === "!<arch>\n");
  const input = bytes.subarray(header + 60);
  assert.equal(input.length, Number(bytes.toString("ascii", header + 48, header + 58)));
  return (file: string) =>
    execFileSync("tar", ["-xOJf", "-", `./data/data/com.termux/files/usr/${file}`], { input });
}

// Android extracts names ending in .so. The verified binaries each have one
// copy of this DT_NEEDED / DT_SONAME string. Preserve all ELF offsets.
function patchTalloc(elf: Buffer) {
  const name = "\0libtalloc.so.2\0";
  const pos = elf.indexOf(name);
  assert(pos >= 0 && pos === elf.lastIndexOf(name), "Expected one libtalloc.so.2 reference");
  elf.fill(0, pos + "\0libtalloc.so".length, pos + name.length);
  return elf;
}

async function launchers(pin: typeof proot) {
  const [aarch64, x86_64] = await Promise.all([
    deb("p/proot", pin, "aarch64"),
    deb("p/proot", pin, "x86_64"),
  ]);
  return { pin, aarch64, x86_64 };
}

async function prepare(stage: string) {
  const binaries = await launchers(proot).catch((error) => {
    if (!(error instanceof PackageUnavailable)) throw error;
    console.warn(error.message, "Trying pinned PRoot", successor.version);
    return launchers(successor);
  });
  const { version, source } = binaries.pin;
  const archive = `proot-v${version}.zip`;
  await download(archive, source, [
    `https://codeload.github.com/termux/proot/zip/refs/tags/v${version}`,
  ]);
  const copying = `proot-${version}/COPYING`;
  execFileSync(jar, ["xf", join(cache, archive), copying], { cwd: stage });
  const licenses = join(stage, "assets/licenses");
  mkdirSync(licenses, { recursive: true });
  renameSync(join(stage, copying), join(licenses, "proot-COPYING.txt"));
  for (const arch of ["aarch64", "x86_64"] as const) {
    const [libtalloc, shared] = await Promise.all([
      deb("libt/libtalloc", talloc, arch),
      deb("liba/libandroid-shmem", shmem, arch),
    ]);
    const dir = join(stage, "jni", abis[arch]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "libproot.so"), patchTalloc(binaries[arch]("bin/proot")));
    writeFileSync(join(dir, "libproot-loader.so"), binaries[arch]("libexec/proot/loader"));
    writeFileSync(
      join(dir, "libtalloc.so"),
      patchTalloc(libtalloc(`lib/libtalloc.so.${talloc.version}`)),
    );
    writeFileSync(join(dir, "libandroid-shmem.so"), shared("lib/libandroid-shmem.so"));
    if (arch === "aarch64") {
      const header = libtalloc("include/talloc.h").toString();
      assert(header.includes("*/"));
      writeFileSync(
        join(licenses, "libtalloc-notice.txt"),
        header.slice(0, header.indexOf("*/") + 2),
      );
      writeFileSync(
        join(licenses, "libandroid-shmem-copyright.txt"),
        shared("share/doc/libandroid-shmem/copyright"),
      );
    }
  }
  writeFileSync(join(stage, "AndroidManifest.xml"), '<manifest package="dev.dshnsh.proot"/>');
  const aar = "android-proot.aar";
  execFileSync(
    jar,
    [
      "--create",
      "--file",
      aar,
      "--no-manifest",
      "--date=2026-01-01T00:00:00Z",
      "AndroidManifest.xml",
      "jni",
      "assets",
    ],
    { cwd: stage },
  );
  renameSync(join(stage, aar), join(output, aar));
  console.log(`Prepared PRoot ${version} for arm64-v8a and x86_64 in .nsh/${aar}`);
}

mkdirSync(cache, { recursive: true });
const stage = mkdtempSync(join(cache, "stage-"));
try {
  await prepare(stage);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
