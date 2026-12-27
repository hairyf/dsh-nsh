#!/usr/bin/env node
const { spawn } = require("node:child_process");
const { name, version, optionalDependencies, private: workspace } = require("../package.json");
const target = `${process.platform}-${process.arch}`;
const dependency = `@${name}/${target}`;

function launch() {
  if (workspace) {
    console.error(`${name}: use the published npm package or run bun run dev:tui from source.`);
    return 1;
  }
  if (!Object.hasOwn(optionalDependencies, dependency)) {
    console.error(`${name}: unsupported platform ${target}`);
    return 1;
  }

  if (process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime) {
    console.error(`${name}: Linux requires glibc; musl is not supported.`);
    return 1;
  }

  let host;
  try {
    const native = require(`${dependency}/package.json`);
    if (native.name !== dependency) throw new Error(`found ${native.name}`);
    if (native.version !== version) throw new Error(`found ${native.version}`);
    host = require.resolve(`${dependency}/${native.main}`);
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

process.exitCode = launch();
