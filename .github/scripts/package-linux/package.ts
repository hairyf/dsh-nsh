import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { machine } from "node:os";
import { join, resolve } from "node:path";
import appConfig from "../../../nsh.json" with { type: "json" };
import { appVersion } from "../release/version.ts";

const { id } = appConfig;

// Pin both official releases: appimagetool otherwise fetches a moving runtime.
const targets = {
  x64: {
    machine: "x86_64",
    deb: "amd64",
    image: "amd64",
    elf: "Advanced Micro Devices X86-64",
    toolSha: "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0",
    runtimeSha: "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
  },
  arm64: {
    machine: "aarch64",
    deb: "arm64",
    image: "aarch64",
    elf: "AArch64",
    toolSha: "f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158",
    runtimeSha: "00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444",
  },
} as const;

export function linuxPlan(env: NodeJS.ProcessEnv, native: string) {
  const { ARCH: arch, FLAVOR: flavor } = env;
  const version = appVersion(env.VERSION);
  assert(arch === "x64" || arch === "arm64", "Unsupported Linux architecture");
  const target = targets[arch];
  assert.equal(native, target.machine, "Expected a native Linux runner");
  assert(
    flavor === "standard" || (flavor === "offline" && arch === "x64"),
    "Unsupported Linux flavor",
  );
  const prefix = `DSH.NSH_${version}`;
  // NSH 0.11 normalizes only the Debian control version and source filename.
  // Its app.json still carries SemVer; the AppImage source has no version.
  const debVersion = version.replace("-", "~");
  return {
    target,
    version,
    debVersion,
    debSource: `dsh-nsh_${debVersion}_${target.deb}.deb`,
    imageSource: `DSH NSH-${target.machine}.AppImage`,
    deb: `${prefix}.${flavor === "offline" ? "Offline" : target.deb}.deb`,
    image: flavor === "standard" ? `${prefix}.${target.image}.AppImage` : undefined,
  };
}

type Plan = ReturnType<typeof linuxPlan>;
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { stdio: "inherit" });
const output = (command: string, ...args: string[]) =>
  execFileSync(command, args, { encoding: "utf8" }).trim();

function verifyElf(path: string, plan: Plan) {
  const arch = output("readelf", "-h", path).match(/^\s*Machine:\s*(.+)$/m)?.[1];
  assert.equal(arch, plan.target.elf, `Wrong ELF architecture: ${path}`);
}

function nonempty(path: string) {
  const file = statSync(path);
  assert(file.isFile() && file.size > 0, `Missing or empty file: ${path}`);
}

export function verifyPayload(root: string, plan: Plan) {
  const app = join(root, "usr/lib", id);
  accessSync(join(root, "usr/bin/DSHNSH"), constants.X_OK);
  nonempty(join(root, `usr/share/applications/${id}.desktop`));
  nonempty(join(root, `usr/share/icons/hicolor/256x256/apps/${id}.png`));
  nonempty(join(app, "nsh/bundle.nshc"));
  const metadata: { id: string; version: string } = JSON.parse(
    readFileSync(join(app, "nsh/app.json"), "utf8"),
  );
  assert.equal(metadata.id, id);
  assert.equal(metadata.version, plan.version);
  const runner = join(app, "DSHNSH");
  verifyElf(runner, plan);
  assert.doesNotMatch(output("ldd", runner), /not found/);
}

// NSH 0.11 only declares GTK and WebKit. Keep its payload and add the audio
// dependencies, including the Ubuntu 24.04 name for ALSA.
export function audioDependencies(control: string): string {
  assert.match(control, /^Depends:/m);
  return control.replace(
    /^Depends:.*$/m,
    "$&, libasound2t64 | libasound2, gstreamer1.0-plugins-base, gstreamer1.0-plugins-good",
  );
}

function buildDeb(out: string, plan: Plan, args: string[]) {
  run("nsh", ...args, "--format", "deb");
  const raw = join(out, plan.debSource);
  const root = join(out, "debian");
  const control = join(root, "DEBIAN/control");
  const deb = join(out, plan.deb);
  run("dpkg-deb", "--raw-extract", raw, root);
  writeFileSync(control, audioDependencies(readFileSync(control, "utf8")));
  run("dpkg-deb", "--root-owner-group", "-Zgzip", "-z4", "--build", root, deb);
  run("dpkg-deb", "--info", deb);
  assert.equal(output("dpkg-deb", "-f", deb, "Architecture"), plan.target.deb);
  assert.equal(output("dpkg-deb", "-f", deb, "Version"), plan.debVersion);
  assert.match(output("dpkg-deb", "-f", deb, "Depends"), /libasound2/);
  run("apt-get", "--simulate", "install", deb);
  const check = join(out, "check-deb");
  run("dpkg-deb", "--extract", deb, check);
  verifyPayload(check, plan);
}

function download(asset: string, path: string, digest: string) {
  run("curl", "-fsSL", "--retry", "3", `https://github.com/AppImage/${asset}`, "-o", path);
  assert.equal(
    createHash("sha256").update(readFileSync(path)).digest("hex"),
    digest,
    `SHA-256 mismatch: ${asset}`,
  );
}

function buildImage(out: string, plan: Plan, args: string[]) {
  const { machine, toolSha, runtimeSha } = plan.target;
  run(
    "sudo",
    "apt-get",
    "-o",
    "Acquire::Retries=3",
    "install",
    "-y",
    "--no-install-recommends",
    "desktop-file-utils",
  );
  const tool = join(out, "tool");
  download(`appimagetool/releases/download/1.9.1/appimagetool-${machine}.AppImage`, tool, toolSha);
  download(
    `type2-runtime/releases/download/20251108/runtime-${machine}`,
    join(out, "runtime"),
    runtimeSha,
  );
  chmodSync(tool, 0o755);
  // NSH sets ARCH and APPIMAGE_EXTRACT_AND_RUN, but only accepts a tool path.
  const wrapper = join(out, "appimagetool");
  writeFileSync(wrapper, '#!/bin/sh\nexec "${0%/*}/tool" --runtime-file "${0%/*}/runtime" "$@"\n', {
    mode: 0o755,
  });
  execFileSync("nsh", [...args, "--format", "appimage"], {
    stdio: "inherit",
    env: { ...process.env, NSH_APPIMAGETOOL: wrapper },
  });
  const image = join(out, plan.imageSource);
  verifyElf(image, plan);
  execFileSync(image, ["--appimage-extract"], { cwd: out, stdio: ["ignore", "ignore", "inherit"] });
  const root = join(out, "squashfs-root");
  accessSync(join(root, "AppRun"), constants.X_OK);
  nonempty(join(root, ".DirIcon"));
  verifyPayload(root, plan);
  return image;
}

if (import.meta.main) {
  assert.equal(process.platform, "linux");
  process.env.LC_ALL = "C";
  const plan = linuxPlan(process.env, machine());
  assert(process.env.RUNNER_TEMP, "Missing RUNNER_TEMP");
  const out = mkdtempSync(join(process.env.RUNNER_TEMP, "dsh-linux-"));
  try {
    const args = [
      "package",
      ".",
      "--target",
      "linux",
      "--name",
      "DSH NSH",
      "--app-version",
      plan.version,
      "--icon",
      resolve("assets/icon.png"),
      "--out",
      out,
    ];
    buildDeb(out, plan, args);
    mkdirSync("dist/release", { recursive: true });
    if (plan.image) {
      const image = buildImage(out, plan, args);
      mkdirSync("dist/updates", { recursive: true });
      const archive = `DSH-NSH-${plan.version}-linux-${plan.target.machine}.tar.gz`;
      copyFileSync(join(out, archive), join("dist/updates", archive));
      const dest = join("dist/release", plan.image);
      copyFileSync(image, dest);
      chmodSync(dest, 0o755);
    }
    const deb = join("dist/release", plan.deb);
    copyFileSync(join(out, plan.deb), deb);
    chmodSync(deb, 0o644);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
