import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packNative } from "./build.ts";
import { renderReadme } from "./readme.ts";
import {
  app,
  checkVersion,
  executable,
  manifest,
  name,
  npm,
  pack,
  target,
  tarballName,
  platformName,
  runners,
  workspace,
} from "./packages.ts";

assert.equal(workspace.name, "dsh-nsh");
const version = checkVersion(workspace.version);
for (const invalid of ["v1.2.3", "01.0.0", "1.2.3-rc", "1.2", "1.2.3+meta"]) {
  assert.throws(() => checkVersion(invalid));
}
const cliManifest = manifest(version);
assert("optionalDependencies" in cliManifest);
const deps = cliManifest.optionalDependencies;
assert.equal(Object.keys(deps).length, 6);
for (const os of ["linux", "darwin", "win32"]) {
  for (const cpu of ["x64", "arm64"]) {
    const native = manifest(version, `${os}-${cpu}`);
    assert("main" in native);
    assert.deepEqual(native.os, [os]);
    assert.deepEqual(native.cpu, [cpu]);
    assert.equal(deps[native.name], version);
    assert.equal(native.main, os === "win32" ? "app/dshnsh.exe" : "app/dshnsh");
  }
}

const cwd = mkdtempSync(join(tmpdir(), "tui npm smoke-"));
try {
  const bundle = join(cwd, app.name);
  const resources = join(bundle, "nsh");
  mkdirSync(join(resources, "assets"), { recursive: true });
  writeFileSync(join(resources, "app.json"), JSON.stringify({ version, id: app.id }));
  writeFileSync(join(resources, "capabilities.json"), "{}");
  writeFileSync(join(resources, "bundle.nshc"), "bytecode");
  writeFileSync(join(resources, "assets/test"), "asset");
  // A native executable also exercises Windows CreateProcess and Unix file modes.
  writeFileSync(
    join(cwd, "mock.rs"),
    `
    fn main() {
        let exe = std::env::current_exe().unwrap();
        let nsh = exe.parent().unwrap().join("nsh");
        assert_eq!(std::fs::read(nsh.join("bundle.nshc")).unwrap(), b"bytecode");
        assert_eq!(std::fs::read(nsh.join("assets/test")).unwrap(), b"asset");
        let mut line = String::new();
        std::io::stdin().read_line(&mut line).unwrap();
        println!("{}:{}", line.trim(), std::env::args().skip(1).collect::<Vec<_>>().join("|"));
        eprintln!("stderr");
        std::process::exit(37);
    }
  `,
  );
  execFileSync("rustc", ["mock.rs", "-o", join(bundle, executable)], { cwd, stdio: "inherit" });
  const cli = pack(cwd, version);
  const native = packNative(cwd, version, bundle);
  // Give npm local tarballs for all optional packages. Only request the CLI;
  // npm must filter mismatched OS, CPU and libc without a registry or scripts.
  const others = Object.keys(runners).filter((key) => key !== target);
  for (const key of others) {
    mkdirSync(join(cwd, key));
    writeFileSync(join(cwd, key, "package.json"), JSON.stringify(manifest(version, key)));
  }
  npm(cwd, ["pack", "--offline", "--ignore-scripts", "--json", ...others.map((key) => `./${key}`)]);
  const overrides = Object.fromEntries(
    Object.keys(runners).map((key) => [
      platformName(key),
      `file:./${tarballName(manifest(version, key))}`,
    ]),
  );
  assert.equal(overrides[platformName(target)], `file:./${native}`);
  const install = (expected: string[], ...flags: string[]) => {
    rmSync(join(cwd, "node_modules"), { recursive: true, force: true });
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, overrides }));
    npm(cwd, [
      "install",
      "--offline",
      "--no-audit",
      "--no-fund",
      "--no-save",
      "--package-lock=false",
      "--ignore-scripts",
      "--include=optional",
      ...flags,
      `./${cli}`,
    ]);
    const scope = join(cwd, "node_modules", `@${name}`);
    assert.deepEqual(existsSync(scope) ? readdirSync(scope) : [], expected);
  };
  install(["linux-arm64"], "--os=linux", "--cpu=arm64", "--libc=glibc");
  install([], "--os=linux", "--cpu=arm64", "--libc=musl");
  install([target]);
  const installed = join(cwd, "node_modules", name);
  assert.equal(readFileSync(join(installed, "README.md"), "utf8"), renderReadme());
  const meta = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(meta.private, undefined);
  assert.equal(meta.scripts, undefined);
  assert.match(readFileSync(join(installed, "bin/index.js"), "utf8"), /^#!\/usr\/bin\/env node\n/);
  assert.deepEqual(meta, cliManifest);
  assert.deepEqual(meta.bin, { dnsh: "bin/index.js", "dsh-nsh": "bin/index.js" });
  const nativeDir = join(cwd, "node_modules", platformName(target));
  const nativeMeta = join(nativeDir, "package.json");
  assert.deepEqual(JSON.parse(readFileSync(nativeMeta, "utf8")), manifest(version, target));
  const installedApp = join(nativeDir, "app");
  if (process.platform === "win32") {
    const dlls = readdirSync(bundle).filter((file) => /\.dll$/i.test(file));
    assert(dlls.includes("vcruntime140.dll"));
    if (process.arch === "x64") assert(dlls.includes("vcruntime140_1.dll"));
    for (const dll of dlls) {
      assert(readFileSync(join(bundle, dll)).equals(readFileSync(join(installedApp, dll))), dll);
    }
    console.log(`Verified ${dlls.length} app-local DLLs after npm install`);
  } else {
    accessSync(join(installedApp, executable), constants.X_OK);
  }
  const run = (command: string) => {
    const bin = join("node_modules", ".bin", command);
    if (process.platform !== "win32") accessSync(join(cwd, bin), constants.X_OK);
    const opts = { cwd, encoding: "utf8" as const, input: "stdin\n", timeout: 15000 };
    return process.platform === "win32"
      ? spawnSync("cmd.exe", ["/d", "/c", `${bin}.cmd`, "--test", "two words"], opts)
      : spawnSync(bin, ["--test", "two words"], opts);
  };
  for (const command of ["dnsh", "dsh-nsh"]) {
    const child = run(command);
    assert.ifError(child.error);
    assert.equal(child.status, 37, child.stderr);
    assert.equal(child.stdout.trim(), "stdin:--test|two words");
    assert.equal(child.stderr.trim(), "stderr");
  }
  writeFileSync(
    nativeMeta,
    JSON.stringify({ ...manifest(version, target), version: "0.0.0-wrong" }),
  );
  const mismatch = run("dnsh");
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /found 0\.0\.0-wrong/);
  rmSync(nativeDir, { recursive: true });
  const missing = run("dsh-nsh");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--include=optional/);
  const standalone = pack(join(cwd, "standalone"), version, bundle, true);
  rmSync(join(cwd, "node_modules"), { recursive: true, force: true });
  npm(cwd, [
    "install",
    "--offline",
    "--ignore-scripts",
    "--no-save",
    "--package-lock=false",
    "./standalone/" + standalone,
  ]);
  const portable = run("dnsh");
  assert.equal(readFileSync(join(installed, "README.md"), "utf8"), renderReadme());
  assert.equal(portable.status, 37, portable.stderr);
  assert.equal(portable.stdout.trim(), "stdin:--test|two words");
  console.log(
    `Passed ${target}: optional dependencies, glibc/musl, dnsh and dsh-nsh, resources, stdio, arguments, exit code, mismatched and missing packages`,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
