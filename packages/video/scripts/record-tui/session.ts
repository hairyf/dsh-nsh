import { copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { npm, pack, workspace } from "../../../../.github/scripts/tui/packages";
import { provider } from "./demo";
import { ownShell } from "./job";

export const cols = 114,
  rows = 32;

export async function stage(bundle: string, dir: string, cwd: string) {
  const native = pack(dir, workspace.version, bundle);
  const launcher = pack(dir, workspace.version);
  npm(dir, [
    "install",
    "-g",
    "--offline",
    "--prefix",
    "./bin",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--include=optional",
    native,
    launcher,
  ]);
  await copyFile(join(dir, "bin/node_modules/dsh-nsh/package.json"), join(cwd, "package.json"));
}

// On Windows a closed job may still have executable images mapped briefly.
// Bun's fs.rm can return EPERM immediately despite maxRetries.
export async function removeSession(dir: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rm(dir, { recursive: true, force: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 8 || !["EPERM", "EBUSY", "ENOTEMPTY"].includes(code ?? "")) throw error;
      await Bun.sleep(100 * (attempt + 1));
    }
  }
}

// The process environment is an allowlist, not a copy of the operator's.
export async function launch(
  dir: string,
  cwd: string,
  binary: string,
  report: (event: string) => void,
  output: (data: Uint8Array) => void,
) {
  const SystemRoot = process.env.SystemRoot!;
  const cmd = join(SystemRoot, "System32", "cmd.exe");
  const node = Bun.which("node.exe");
  if (!node) throw new Error("Node.js is required");
  const home = join(dir, "home"),
    dsh = join(home, ".dsh"),
    tmp = join(dir, "tmp");
  for (const sub of [
    join(dsh, "dsh-runtimes"),
    join(home, "roaming"),
    join(home, "local"),
    join(home, "nsh"),
    tmp,
  ])
    await mkdir(sub, { recursive: true });
  const block = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(s) {
        s.terminate();
      },
      data(s) {
        s.terminate();
      },
    },
  });
  const proxy = `http://127.0.0.1:${block.port}`;
  let local: ReturnType<typeof provider> | undefined;
  const cleanup = async () => {
    block.stop(true);
    await local?.server.stop(true);
  };
  try {
    local = provider(report);
    const { server, key } = local;
    await Bun.write(
      join(dsh, "dsh-runtimes/environment.json"),
      JSON.stringify({ proxy, mode: "managed" }),
    );
    let closing = false;
    let returned: (() => void) | undefined;
    const backAtPrompt = new Promise<void>((resolve) => {
      returned = resolve;
    });
    const decoder = new TextDecoder();
    let tail = "";
    const child = Bun.spawn([cmd, "/d", "/q", "/k", "cls"], {
      cwd,
      windowsHide: true,
      env: {
        SystemRoot,
        ComSpec: cmd,
        PATH: [join(dir, "bin"), dirname(node)].join(";"),
        PATHEXT: ".EXE;.CMD",
        PROMPT: "dsh-nsh$G$S",
        USERPROFILE: home,
        HOME: home,
        DSH_HOME: dsh,
        TEMP: tmp,
        TMP: tmp,
        TMPDIR: tmp,
        APPDATA: join(home, "roaming"),
        LOCALAPPDATA: join(home, "local"),
        USERNAME: "",
        USERDOMAIN: "",
        LOGONSERVER: "",
        HOMEDRIVE: home.slice(0, 2),
        HOMEPATH: home.slice(2),
        NSH_HOME: join(home, "nsh"),
        DSH_BIN: binary,
        DSH_TELEMETRY_DISABLED: "1",
        DEEPSEEK_API_KEY: key,
        DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.port}/v1`,
        HTTP_PROXY: proxy,
        HTTPS_PROXY: proxy,
        ALL_PROXY: proxy,
        NO_PROXY: "127.0.0.1,localhost",
        NODE_USE_ENV_PROXY: "1",
        npm_config_offline: "true",
        COREPACK_ENABLE_NETWORK: "0",
        TERM: "xterm-256color",
        LANG: "en_US.UTF-8",
      },
      terminal: {
        cols,
        rows,
        data: (_, data) => {
          if (!closing) return output(data);
          tail = (tail + decoder.decode(data, { stream: true })).slice(-1024);
          if (tail.includes("dsh-nsh> ")) returned?.();
        },
      },
    });
    const pty = child.terminal!;
    let closeJob: () => void;
    try {
      closeJob = ownShell(child.pid);
    } catch (error) {
      child.kill();
      await child.exited;
      pty.close();
      throw error;
    }
    async function shutdown(graceful: boolean) {
      closing = true;
      try {
        if (graceful && child.exitCode === null) {
          // The TUI's documented idle exit. Never issue a shell command before
          // the npm launcher returns to our own cmd.exe prompt.
          pty.write("\x04\x04");
          await Promise.race([backAtPrompt, child.exited, Bun.sleep(3000)]);
          if (child.exitCode === null && tail.includes("dsh-nsh> ")) {
            pty.write("exit\r");
            await Promise.race([child.exited, Bun.sleep(1500)]);
            if (child.exitCode === 0) report("shell exited");
          }
        }
      } finally {
        closeJob();
        try {
          await child.exited;
          pty.close();
        } finally {
          await cleanup();
        }
      }
    }
    return { child, shutdown };
  } catch (e) {
    await cleanup();
    throw e;
  }
}
