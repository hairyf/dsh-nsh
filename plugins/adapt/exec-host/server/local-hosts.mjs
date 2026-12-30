// Local execution providers use DSH's authenticated transport over stdio.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const name = "nsh-local-hosts";
export const inject = ["connection", "execHosts", "subprocess"];

const run = promisify(execFile);

function target(kind, address, name, running, detail) {
  return {
    host: {
      kind, id: kind + ":" + address, name, address, port: 0,
      username: null, fingerprint: null, relayUrl: null, latencyMs: null,
      hasDsh: false, connected: false,
    },
    running, detail,
  };
}

export function parseTargets(kind, bytes) {
  if (kind === "wsl") {
    // wsl.exe emits UTF-16LE when piped, except with WSL_UTF8=1.
    const text = bytes.toString(bytes.includes(0) ? "utf16le" : "utf8").replace(/^\uFEFF/, "");
    return text.split(/\r?\n/).map((s) => s.trim())
      .filter((s) => s && !s.startsWith("-") && !/\p{Cc}/u.test(s))
      .filter((name) => !/^docker-desktop(?:-data)?$/i.test(name))
      .map((name) => target(kind, name, name, true, ""));
  }
  return bytes.toString("utf8").split(/\r?\n/).filter(Boolean).map((line) => {
    const row = JSON.parse(line);
    if (!/^[a-f0-9]{64}$/.test(row.ID) || typeof row.Names !== "string") {
      throw Error("workspace/invalid-container");
    }
    return target(kind, row.ID, row.Names, row.State === "running", row.Image || "");
  });
}

async function discover(ctx, kind, signal) {
  const wsl = kind === "wsl";
  if (kind !== "docker" && !(wsl && process.platform === "win32")) {
    throw Error("workspace/invalid-kind");
  }
  const binary = await ctx.subprocess.resolveExecutable(wsl ? "wsl.exe" : "docker", undefined, signal);
  const args = wsl ? ["--list", "--quiet"] : ["ps", "-a", "--no-trunc", "--format", "{{json .}}"];
  const { stdout } = await run(binary, args, {
    signal, timeout: 15000, windowsHide: true, encoding: "buffer", maxBuffer: 4194304,
  });
  return { binary, rows: parseTargets(kind, stdout) };
}

// Read exactly the bundle length: subsequent bytes on stdin are DSH frames.
// Use a private temporary module so the official daemon can spawn its worker
// from import.meta.url. No paths or commands are interpolated into this script.
function bootstrap() {
  if (Number(process.versions.node.split(".")[0]) < 24) {
    throw Error("The target environment requires Node.js 24 or newer.");
  }
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "nsh-host-"));
  const file = path.join(dir, "daemon.mjs");
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  const data = Buffer.alloc(Number(process.argv[1]));
  for (let offset = 0; offset < data.length;) {
    const n = fs.readSync(0, data, offset, data.length - offset);
    if (!n) throw Error("workspace/incomplete-daemon");
    offset += n;
  }
  fs.writeFileSync(file, data, { mode: 0o600 });
  process.argv = [process.execPath, file, "serve", "--stdio"];
  for (const entry of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(entry)) continue;
    const rg = path.join(entry, "rg");
    if (fs.existsSync(rg)) {
      process.argv.push("--ripgrep", rg);
      break;
    }
  }
  import(require("node:url").pathToFileURL(file).href);
}

export function transport(ctx, binary, host) {
  return {
    async open({ signal, killGraceMs }) {
      const require = createRequire(process.argv[1]);
      const daemon = await readFile(require.resolve("@deepseek-ai/dsh-exec-host/daemon.js"), { signal });
      const prefix = host.kind === "docker"
        ? ["exec", "-i", host.address]
        : ["--distribution", host.address, "--cd", "~", "--exec"];
      const child = ctx.subprocess.spawn({
        argv: [binary, ...prefix, "node", "-e", "(" + bootstrap.toString() + ")()", String(daemon.length)],
        cwd: process.cwd(), graceMs: killGraceMs + 2000,
        stdio: { stdin: "pipe", stdout: "pipe", stderr: { maxBytes: 8192 } },
      });
      const ended = child.done.then(
        () => new Error(host.name + ": " + (child.collected.stderr?.readFrom(0).text.trim() || "workspace/host-exited")),
        (error) => error,
      );
      child.stdin.on("error", () => child.terminate());
      child.stdin.write(daemon);
      return {
        input: child.stdout, output: child.stdin, ended,
        security: { kind: "authenticated-transport" },
        close: () => child.terminate(),
      };
    },
  };
}

export function apply(ctx) {
  ctx.effect(() => {
    const hosts = new Map();
    const lifetime = new AbortController();
    const unregister = ctx.connection.fetch.register({
      path: "/api/nsh-exec-host/targets", methods: ["POST"], requestBody: "buffered",
      async fetch(request) {
        try {
          const { kind, selected } = await request.json();
          const signal = AbortSignal.any([request.signal, lifetime.signal]);
          const { binary, rows } = await discover(ctx, kind, signal);
          signal.throwIfAborted();
          if (selected == null) return Response.json({ ok: true, value: rows });
          const row = rows.find((item) => item.host.id === selected);
          if (!row) throw Error("workspace/target-not-found");
          if (!row.running) throw Error("workspace/container-stopped");
          const { host } = row;
          if (!hosts.has(host.id)) {
            const info = { handle: ctx.execHosts.handle("nsh-" + host.id), displayName: host.name };
            hosts.set(host.id, ctx.execHosts.register(info, transport(ctx, binary, host)));
          }
          return Response.json({ ok: true, value: host });
        } catch (error) {
          return Response.json({ ok: false, error: String(error.message || error).replaceAll("\0", "") });
        }
      },
    });
    return () => {
      lifetime.abort();
      unregister();
      for (const remove of hosts.values()) remove();
    };
  }, name);
}
