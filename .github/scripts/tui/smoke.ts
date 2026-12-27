import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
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
import {
  app,
  checkVersion,
  command,
  executable,
  manifest,
  name,
  npm,
  pack,
  target,
  workspace,
} from "./packages.ts";

assert.equal(workspace.name, "dsh-nsh");
assert.deepEqual(workspace.bin, { "dsh-nsh": "bin/index.js" });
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
    assert.equal(native.main.endsWith(".exe"), os === "win32");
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
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  npm(cwd, [
    "install",
    "--offline",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    `./${native}`,
    `./${cli}`,
  ]);
  const installed = join(cwd, "node_modules", name);
  const meta = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert.equal(meta.private, undefined);
  assert.equal(meta.scripts, undefined);
  assert.match(readFileSync(join(installed, "bin/index.js"), "utf8"), /^#!\/usr\/bin\/env node\n/);
  assert.deepEqual(meta, manifest(version));
  const bin = join("node_modules", ".bin", command);
  const installedApp = join(cwd, "node_modules", `${name}-${target}`, "app");
  if (process.platform === "win32") {
    const dlls = readdirSync(bundle).filter((file) => /\.dll$/i.test(file));
    assert(dlls.includes("vcruntime140.dll"));
    if (process.arch === "x64") assert(dlls.includes("vcruntime140_1.dll"));
    for (const dll of dlls) {
      assert(readFileSync(join(bundle, dll)).equals(readFileSync(join(installedApp, dll))), dll);
    }
    console.log(`Verified ${dlls.length} app-local DLLs after npm install`);
  } else {
    accessSync(join(cwd, bin), constants.X_OK);
    accessSync(join(installedApp, executable), constants.X_OK);
  }
  const run = () => {
    const opts = { cwd, encoding: "utf8" as const, input: "stdin\n", timeout: 15000 };
    return process.platform === "win32"
      ? spawnSync("cmd.exe", ["/d", "/c", `${bin}.cmd`, "--test", "two words"], opts)
      : spawnSync(bin, ["--test", "two words"], opts);
  };
  const child = run();
  assert.ifError(child.error);
  assert.equal(child.status, 37, child.stderr);
  assert.equal(child.stdout.trim(), "stdin:--test|two words");
  assert.equal(child.stderr.trim(), "stderr");
  rmSync(join(cwd, "node_modules", `${name}-${target}`), { recursive: true });
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--include=optional/);
  console.log(
    `Passed ${target}: offline npm install, bin, resources, stdio, arguments, exit code and missing package`,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
