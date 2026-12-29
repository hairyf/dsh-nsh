import { Terminal } from "@xterm/headless";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkVersion, npm, target, tuiAsset } from "./packages.ts";

const packages = "dist/tui-github";
const suffix = `-${target}.tgz`;
const files = readdirSync(packages).filter((file) => file.endsWith(suffix));
assert.equal(files.length, 1, `Expected one standalone dnsh package for ${target}`);
const version = checkVersion(files[0].slice("dnsh-".length, -suffix.length));
assert.equal(files[0], tuiAsset(version, target));

async function run(cwd: string) {
  const size = { cols: 120, rows: 35 };
  const screen = new Terminal({ ...size, allowProposedApi: true });
  const terminal = new Bun.Terminal({
    ...size,
    data: (_, bytes) => screen.write(new Uint8Array(bytes)),
  });
  const bin = join("node_modules", ".bin", "dnsh");
  const command =
    process.platform === "win32" ? ["cmd.exe", "/d", "/c", bin + ".cmd"] : [join(cwd, bin)];
  const child = Bun.spawn(command, {
    cwd,
    terminal,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      ComSpec: process.env.ComSpec,
      PATHEXT: process.env.PATHEXT,
      TERM: "xterm-256color",
      LANG: "en_US.UTF-8",
      DSH_HOME: join(cwd, ".dsh"),
      HOME: cwd,
      USERPROFILE: cwd,
      APPDATA: cwd,
      LOCALAPPDATA: cwd,
      TEMP: cwd,
      TMP: cwd,
    },
  });

  function lines() {
    const buffer = screen.buffer.active;
    return Array.from(
      { length: screen.rows },
      (_, row) => buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "",
    );
  }

  async function waitFor(label: string, ready: (rows: string[]) => boolean) {
    const deadline = Date.now() + 60_000;
    while (!ready(lines())) {
      if (Date.now() >= deadline || child.exitCode !== null) {
        throw Error(`Waiting for ${label} (exit ${child.exitCode})\n${lines().join("\n")}`);
      }
      await Bun.sleep(50);
    }
  }

  const footer = `dsh-nsh v${version}`;
  const draft = "CI 草稿";
  try {
    await waitFor("launchpad", (rows) => rows[34].includes(footer));
    assert.equal(screen.buffer.active.type, "alternate");
    terminal.write(draft);
    await waitFor("draft", (rows) => rows.some((row) => row.includes(draft)));
    screen.resize(65, 25);
    terminal.resize(65, 25);
    await waitFor(
      "narrow launchpad retaining the draft",
      (rows) => rows[24].includes(footer) && rows.some((row) => row.includes(draft)),
    );
    terminal.write("\x1b");
    await waitFor("Escape to clear the draft", (rows) => rows.every((row) => !row.includes(draft)));
    terminal.write("/exit");
    await waitFor("exit command", (rows) => rows.some((row) => row.includes("/exit")));
    terminal.write("\r");
    await waitFor("launcher exit", () => child.exitCode !== null);
    assert.equal(await child.exited, 0);
    await new Promise<void>((resolve) => screen.write("", resolve));
    assert.equal(screen.buffer.active.type, "normal", "dnsh did not restore the terminal");
    console.log(
      `Passed ${target}: dnsh startup, Unicode input, resize, Escape, /exit and terminal restoration`,
    );
  } finally {
    if (child.exitCode === null) child.kill();
    terminal.close();
    screen.dispose();
  }
}

// Let Actions clean up after Bun exits and releases its ConPTY handles.
const runnerTemp = process.env.RUNNER_TEMP;
const cwd = mkdtempSync(join(runnerTemp || tmpdir(), "dnsh pty-"));
try {
  copyFileSync(join(packages, files[0]), join(cwd, "dnsh.tgz"));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true }));
  npm(cwd, ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "./dnsh.tgz"]);
  await run(cwd);
} finally {
  if (!runnerTemp) rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
