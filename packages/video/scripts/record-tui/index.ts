// Reproduce in a dedicated Windows Terminal (114x32, Command Prompt profile).
// Start window-only capture during the countdown. No desktop/global input.
// bun scripts/record-tui/index.ts <tui-bundle> <dsh-runtime.exe>
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { question } from "./demo";
import { childOutput } from "./output";
import { cols, rows, launch, stage, removeSession } from "./session";

export async function play(
  dir: string,
  cwd: string,
  runtime: string,
  start: () => Promise<void>,
  check: () => void,
  report: (message: string) => void,
) {
  assert(
    process.env.WT_SESSION && process.stdin.isTTY && process.stdout.isTTY,
    "Use a dedicated Windows Terminal",
  );
  const decode = childOutput();
  let seen = "",
    aborted = false,
    done = false;
  let ioError: Error | undefined;
  function fail(error: Error) {
    ioError ??= error;
    aborted = true;
  }
  const input = () => fail(new Error("External input interrupted the private terminal"));
  function guard() {
    if (ioError) throw ioError;
    check();
    assert(
      process.stdout.columns === cols && process.stdout.rows === rows,
      `Expected ${cols}x${rows} terminal, got ${process.stdout.columns}x${process.stdout.rows}`,
    );
  }
  guard();
  function display(bytes: Uint8Array) {
    let text = decode(bytes);
    // Info and Welcome truncate the same private demo directory at different
    // cell widths. Redact only exact matches, keeping every following cell.
    for (const width of [22, 72, cwd.length]) {
      const privatePath = width === cwd.length ? cwd : cwd.slice(0, width) + "…";
      if (text.includes(privatePath)) {
        text = text.replaceAll(privatePath, " ".repeat(privatePath.length));
        report(`redacted private directory (${privatePath.length} cells)`);
      }
    }
    seen += text;
    if (
      /\\Users\\|\\AppData\\|\.secret\.json|[a-z]:\\|127\.0\.0\.1|x-api-key|\.gemini|antigravity/i.test(
        seen,
      ) ||
      (process.env.USERNAME && seen.toLowerCase().includes(process.env.USERNAME.toLowerCase()))
    ) {
      fail(new Error("Private data rejected before display"));
    }
    if (!aborted) {
      try {
        guard();
        process.stdout.write(text);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }
  const { child, shutdown } = await launch(
    dir,
    cwd,
    runtime,
    (event) => {
      report(event);
      if (event === "stream complete") done = true;
      if (event.startsWith("Unexpected")) fail(new Error(event));
    },
    display,
  );
  const pty = child.terminal!;
  let complete = false;
  const wasRaw = process.stdin.isRaw;
  async function type(text: string, interval: number) {
    for (const char of text) {
      guard();
      assert(child.exitCode === null, `Private shell exited early (${child.exitCode})`);
      pty.write(char);
      report(char === "\r" ? "Enter" : char);
      await Bun.sleep(interval);
    }
  }
  try {
    process.stdin.on("error", fail);
    process.stdout.on("error", fail);
    process.stdin.setRawMode(true);
    process.stdin.on("data", input);
    await Bun.sleep(300);
    guard();
    assert(seen.includes("dsh-nsh>"), "Command Prompt did not start");

    await Bun.sleep(200);
    await type("dnsh", 133);
    await Bun.sleep(166);
    await type("\r", 300);
    // The local DSH handshake clears the 15-cell startup indicator.
    const deadline = performance.now() + 8000;
    while (!seen.includes(`\x1b[${rows};1H\x1b[15X`)) {
      guard();
      assert(performance.now() < deadline, "DSH initialization timeout");
      await Bun.sleep(50);
    }
    report("DSH ready");
    assert(seen.includes("Say something"), "Missing application prompt");
    // The fresh profile defaults to Info. Toggle the split without focusing it.
    // Enter mounts the chat and starts the one-shot native wordmark sweep:
    // arm capture before that key, not after the first Info frame.
    await type("/panel toggle", 75);
    await start();
    guard();
    await Bun.sleep(230);
    report("open chat");
    await type("\r", 3560);
    for (const section of ["Session", "Model & mode", "Context & usage", "Runtime", "Ctrl+B"]) {
      assert(seen.includes(section), `Missing ${section}`);
    }
    guard();
    report("Info: Session / Model & mode / Context & usage / Runtime / Ctrl+B");

    report("session ready");
    await type(question, 68);
    await Bun.sleep(160);
    await type("\r", 3400);
    guard();
    assert(done && seen.includes("package.json"), "No completed local search and reply");
    await Bun.sleep(1600);
    guard();
    report("complete");
    complete = true;
  } finally {
    try {
      await shutdown(complete && !aborted);
    } finally {
      process.stdin.off("data", input);
      process.stdin.setRawMode(wasRaw);
      process.stdin.pause();
      process.stdin.off("error", fail);
      process.stdout.off("error", fail);
    }
  }
}

if (import.meta.main) {
  assert(
    process.platform === "win32" && process.arch === "x64" && process.argv.length === 4,
    "Expected a Windows TUI bundle and official offline DSH runtime",
  );
  const [bundle, runtime] = process.argv.slice(2).map((p) => resolve(p));
  assert(await Bun.file(runtime).exists(), "Missing DSH runtime");
  const dir = await mkdtemp(join(tmpdir(), "dsh-video-"));
  try {
    const cwd = join(dir, "dsh-nsh");
    await mkdir(cwd);
    await stage(bundle, dir, cwd);
    process.stdout.write("\x1b]0;dsh-nsh\x07");
    await play(
      dir,
      cwd,
      runtime,
      () => Bun.sleep(5000),
      () => {},
      () => {},
    );
  } finally {
    await removeSession(dir);
  }
}
