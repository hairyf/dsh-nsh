#!/usr/bin/env node
const { spawn } = require("node:child_process");
const {
  name,
  version,
  optionalDependencies,
  main,
  private: workspace,
} = require("../package.json");
const target = `${process.platform}-${process.arch}`;
const dependency = `@${name}/${target}`;

function launch() {
  if (workspace) {
    console.error(`${name}: use the published npm package or run bun run dev:tui from source.`);
    return 1;
  }
  if (!main && !Object.hasOwn(optionalDependencies, dependency)) {
    console.error(`${name}: unsupported platform ${target}`);
    return 1;
  }

  if (process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime) {
    console.error(`${name}: Linux requires glibc; musl is not supported.`);
    return 1;
  }

  let host;
  try {
    const native = main ? require("../package.json") : require(`${dependency}/package.json`);
    if (native.name !== (main ? name : dependency)) throw new Error(`found ${native.name}`);
    if (native.version !== version) throw new Error(`found ${native.version}`);
    host = require.resolve(main ? `../${main}` : `${dependency}/${native.main}`);
  } catch (error) {
    console.error(
      `${name}: need ${dependency}@${version}. Reinstall with --include=optional.\n${error.message}`,
    );
    return 1;
  }

  const child = spawn(host, process.argv.slice(2), { stdio: "inherit" });
  child.on("error", (error) => {
    console.error(`${name}: ${error.message}`);
    process.exitCode = 1;
  });
  const signals = process.platform === "win32" ? ["SIGINT"] : ["SIGINT", "SIGTERM", "SIGHUP"];
  const forward = (signal) => child.kill(signal);
  for (const signal of signals) process.on(signal, forward);
  child.on("close", (code, signal) => {
    for (const sig of signals) process.off(sig, forward);
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
}

function compare(left, right) {
  const numbers = (value) => value.split(/-alpha\.|\./).map(Number);
  const a = numbers(left);
  const b = numbers(right);
  for (let i = 0; i < 4; i++) {
    const difference = (a[i] ?? Number.MAX_SAFE_INTEGER) - (b[i] ?? Number.MAX_SAFE_INTEGER);
    if (difference) return difference;
  }
  return 0;
}

async function update() {
  const { createHash } = require("node:crypto");
  const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
  const { join } = require("node:path");
  const { tmpdir } = require("node:os");
  const { execFileSync } = require("node:child_process");
  const repo = "hairyf/dsh-nsh";
  const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw Error(`GitHub HTTP ${response.status}`);
  const releases = await response.json();
  const candidates = releases.filter(
    (r) =>
      !r.draft &&
      /^v\d+\.\d+\.\d+(-alpha\.\d+)?$/.test(r.tag_name) &&
      (version.includes("-alpha.") || (!r.prerelease && !r.tag_name.includes("-alpha."))) &&
      compare(r.tag_name.slice(1), version) > 0,
  );
  candidates.sort((a, b) => compare(b.tag_name.slice(1), a.tag_name.slice(1)));
  if (!candidates.length) return console.log(`dnsh ${version} is up to date.`);
  const release = candidates[0];
  const next = release.tag_name.slice(1);
  const file = `dnsh-${next}-${target}.tgz`;
  const asset = release.assets.find((a) => a.name === file);
  if (!asset?.digest) throw Error(`No verified download available for ${target} yet.`);
  console.log(`Updating dnsh ${version} → ${next}`);
  const download = await fetch(`https://github.com/${repo}/releases/download/v${next}/${file}`, {
    signal: AbortSignal.timeout(300000),
  });
  if (!download.ok) throw Error(`Download HTTP ${download.status}`);
  const bytes = Buffer.from(await download.arrayBuffer());
  if ("sha256:" + createHash("sha256").update(bytes).digest("hex") !== asset.digest)
    throw Error("Invalid release checksum");
  const cwd = mkdtempSync(join(tmpdir(), "dnsh-"));
  try {
    writeFileSync(join(cwd, "update.tgz"), bytes);
    const options = { cwd, stdio: "inherit" };
    const args = [
      "install",
      "--global",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "./update.tgz",
    ];
    if (process.platform === "win32")
      execFileSync("cmd.exe", ["/d", "/c", "npm", ...args], options);
    else execFileSync("npm", args, options);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (!workspace && process.argv[2] === "update" && process.argv.length === 3) {
  update().catch((error) => {
    console.error(`dnsh: ${error.message}`);
    process.exitCode = 1;
  });
} else process.exitCode = launch();
