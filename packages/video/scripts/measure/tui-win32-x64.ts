// From packages/video, in a quiet session on Windows x64 (Bun 1.5.0):
// bun scripts/measure/tui-win32-x64.ts <unpacked app dir> <offline DSH exe> <scratch dir>
// Keep the extracted DSH wheel's resources alongside its exe. Only JSON goes to stdout.
// Timing only. Measure the two npm archives separately with install-package.ts.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem, version } from "node:os";
import { join, resolve } from "node:path";
import { cpuTime, systemTime, waitForExit } from "./windows";

assert.equal(process.argv.length, 5, "Expected TUI bundle, DSH executable and scratch directory");
const [bundle, dsh, scratch] = process.argv.slice(2).map((arg) => resolve(arg));
const executable = join(bundle, "dshnsh.exe");
const app = JSON.parse(readFileSync(join(bundle, "nsh/app.json"), "utf8"));
const size = { cols: 120, rows: 36 };
const idleAtMs = [5000, 5500, 6000, 6500, 7000];
const prompt = "Say something, or type / for commands…";
const menu = "Start a new chat in this workspace";

function sha256(value: string | Buffer) {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

// Reject a debug host, a substituted UI fixture, a shim or a different build.
function identify() {
  assert.equal(app.id, "dev.dshnsh.app");
  assert.equal(app.version, "0.1.0-alpha.1");
  const files = readdirSync(bundle, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      assert(entry.isFile());
      return join(entry.parentPath, entry.name)
        .slice(bundle.length + 1)
        .replaceAll("\\", "/");
    })
    .sort();
  let bytes = 0;
  const hashes = files.map((name) => {
    const file = readFileSync(join(bundle, name));
    bytes += file.length;
    return `${name}:${sha256(file)}`;
  });
  const treeSha256 = sha256(hashes.join("\n"));
  assert.equal(treeSha256, "c01ea14d7084599b23e06d1f14af9c3070437928f06ec99bb679ee5d6e415fea");
  const runtimeSha256 = sha256(readFileSync(dsh));
  assert.equal(runtimeSha256, "6b8cc6498a7ba84b58d1042754ded337fab176374a2e4a4b6fe49775d38bdc39");
  return {
    bundle: { name: app.name, version: app.version, files: files.length, bytes, treeSha256 },
    runtime: { version: "0.3.0-rc.2", exeSha256: runtimeSha256 },
  };
}

function isolate(root: string, proxy: string) {
  const home = join(root, "home");
  const cwd = join(root, "work");
  const tmp = join(root, "tmp");
  // No inherited profile, workspace, model credentials or tools. Bun on Windows
  // otherwise supplies some identity and home variables even with a custom env.
  const env = {
    SystemRoot: process.env.SystemRoot,
    PATH: "",
    USERNAME: "",
    USERDOMAIN: "",
    LOGONSERVER: "",
    HOME: home,
    USERPROFILE: home,
    HOMEDRIVE: home.slice(0, 2),
    HOMEPATH: home.slice(2),
    APPDATA: join(home, "roaming"),
    LOCALAPPDATA: join(home, "local"),
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
    NSH_HOME: join(home, "nsh"),
    DSH_HOME: join(home, "dsh"),
    DSH_BIN: dsh,
    DSH_TELEMETRY_DISABLED: "1",
    npm_config_offline: "true",
    COREPACK_ENABLE_NETWORK: "0",
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    ALL_PROXY: proxy,
    NO_PROXY: "127.0.0.1,localhost",
    NODE_USE_ENV_PROXY: "1",
    TERM: "xterm-256color",
    LANG: "en_US.UTF-8",
  };
  const tools = join(env.DSH_HOME, "dsh-runtimes");
  for (const path of [cwd, tmp, tools, env.APPDATA, env.LOCALAPPDATA, env.NSH_HOME]) {
    mkdirSync(path, { recursive: true });
  }
  writeFileSync(join(tools, "environment.json"), JSON.stringify({ proxy, mode: "managed" }));
  return { cwd, env };
}

function median(values: number[]) {
  assert(values.length % 2 === 1 && values.every(Number.isFinite));
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

const ms = (value: number) => Number(value.toFixed(2));

async function measure(root: string, proxy: string) {
  const options = isolate(root, proxy);
  const decoder = new TextDecoder();
  let output = "";
  let first = 0,
    key = 0,
    candidates = 0,
    restored = 0,
    cleared = 0;
  let enginePid = 0;
  // Timestamp the arrival of the chunk completing each marker, not the first
  // terminal escape, the end of parsing, or a pixel on a physical display.
  const terminal = new Bun.Terminal({
    ...size,
    data(term, bytes) {
      const now = performance.now();
      output += decoder.decode(bytes, { stream: true });
      if (
        !first &&
        [prompt, "Sessions & workspaces", "Settings", "Help", `dsh-nsh v${app.version}`].every(
          (s) => output.includes(s),
        )
      ) {
        first = now;
        output = "";
        key = performance.now();
        term.write("/");
      } else if (first && !candidates && output.includes("commands") && output.includes(menu)) {
        candidates = now;
        output = "";
        term.write("\x7f"); // Backspace. Never submit a prompt.
      } else if (candidates && !restored && output.includes(prompt)) {
        restored = now;
      }
      // This build at 120×36 clears the 15-cell DSH spinner in the bottom
      // row when the local handshake succeeds. Do not count an error page.
      if (restored && !cleared && output.includes("\x1b[36;1H\x1b[15X")) cleared = now;
    },
  });
  const before = systemTime();
  const start = performance.now();
  const proc = Bun.spawn([executable], { ...options, terminal, windowsHide: true, timeout: 12000 });
  try {
    const idle = [];
    for (const at of idleAtMs) {
      await Bun.sleep(Math.max(0, start + at - performance.now()));
      assert.equal(proc.exitCode, null, "Early TUI exit");
      assert(
        first && candidates && restored,
        "Missing launchpad or failed / → candidate → backspace",
      );
      assert(cleared && !/failed|retry/i.test(output), "DSH not ready for idle measurement");
      if (!enginePid) {
        // Only the public record from the new private home; never read the secret endpoint.
        const path = join(options.env.DSH_HOME, "dsh-nsh/runtime.tui.json");
        const record = JSON.parse(readFileSync(path, "utf8"));
        assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(record.hostUrl) && record.profile === "nsh");
        assert(Number.isSafeInteger(record.pid) && record.pid > 0);
        enginePid = record.pid;
      }
      cpuTime(enginePid); // Check that the separate local runtime is still alive.
      idle.push(cpuTime(proc.pid));
    }
    const after = systemTime();
    const idleCpuMs = idle[idle.length - 1] - idle[0];
    assert(idleCpuMs <= 100, "More than 5% of one CPU during idle window");
    return {
      firstScreenMs: ms(first - start),
      slashMenuMs: ms(candidates - key),
      startToMenuMs: ms(candidates - start),
      idleCpuMs,
      systemBusyPct: ms(100 * (1 - (after.idle - before.idle) / (after.total - before.total))),
    };
  } finally {
    if (proc.exitCode === null) proc.kill();
    await proc.exited;
    terminal.close();
    if (enginePid) waitForExit(enginePid); // DSH NSH owns the engine in a kill-on-close job.
  }
}

const source = identify();
const environment = {
  os: `${version()} ${release()} ${process.arch}`,
  cpu: cpus()[0].model.trim(),
  logicalCpus: cpus().length,
  usableRamBytes: totalmem(),
  bun: Bun.version,
  conpty: size,
};

async function trial() {
  // The optional tool installer is pointed at our own loopback-only, refusing
  // socket. No proxy forwarding, DNS lookup, model call, auth or user service.
  let refused = 0;
  const blocker = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        refused++;
        socket.terminate();
      },
      data(socket) {
        socket.terminate();
      },
    },
  });
  const root = mkdtempSync(join(scratch, "tui-"));
  try {
    const result = await measure(root, `http://127.0.0.1:${blocker.port}`);
    assert(refused > 0, "Expected the offline tool check to be refused");
    return { ...result, refused };
  } finally {
    blocker.stop(true);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

const warmup = await trial();
const samples = [];
for (let i = 0; i < 7; i++) samples.push(await trial());
const result = {
  measuredUtc: new Date().toISOString(),
  ...source,
  environment,
  protocol: {
    scope:
      "TUI only. Fresh isolated profile per process, local DSH, no account or model request. One warm-up excluded; 7 serial trials, warm filesystem cache.",
    firstScreenMs:
      "Immediately before spawning dshnsh.exe to ConPTY output with launchpad prompt, actions and version. Not npm, terminal paint, engine readiness or cold boot.",
    slashMenuMs:
      "Immediately write / on launchpad output; measure write to receipt of commands and the new candidate description. Then backspace.",
    startToMenuMs: "Same spawn to same candidate, including the initial prompt.",
    idleAtMs,
    refused: "Loopback proxy connections rejected, never forwarded.",
    bundleBytes:
      "Sum of unpacked platform app files, excluding npm launcher and separate DSH runtime. MB = 1000000 bytes.",
  },
  warmup,
  samples,
  median: {
    firstScreenMs: median(samples.map((s) => s.firstScreenMs)),
    slashMenuMs: median(samples.map((s) => s.slashMenuMs)),
    startToMenuMs: median(samples.map((s) => s.startToMenuMs)),
  },
};
console.log(JSON.stringify(result, null, 2));
