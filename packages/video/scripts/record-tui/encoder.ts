// Node 24 worker. Never inherit the terminal's descriptors for the video pipeline.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

export const filter = "crop=1616:909:8:65,scale=1600:900:flags=lanczos";

export function encoderArgs(output: string, graph = filter) {
  return [
    "-hide_banner",
    "-v",
    "error",
    "-probesize",
    "32",
    "-analyzeduration",
    "0",
    "-f",
    "image2pipe",
    "-framerate",
    "30",
    "-c:v",
    "bmp",
    "-i",
    "pipe:0",
    "-an",
    "-vf",
    graph,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "8",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-n",
    output,
  ];
}

// Exercise the actual filters, encoder and muxer with one blank BMP before
// creating a window. No recording is published by this check.
export function preflight(ffmpeg: string, dir: string, graph = filter) {
  const tmp = mkdtempSync(join(dir, "probe-"));
  try {
    const frame = Buffer.alloc(54 + 1650 * 983 * 4);
    frame.write("BM");
    frame.writeUInt32LE(frame.length, 2);
    frame.writeUInt32LE(54, 10);
    frame.writeUInt32LE(40, 14);
    frame.writeInt32LE(1650, 18);
    frame.writeInt32LE(-983, 22);
    frame.writeUInt16LE(1, 26);
    frame.writeUInt16LE(32, 28);
    const probe = spawnSync(ffmpeg, encoderArgs(join(tmp, "frame.mp4"), graph), {
      input: frame,
      windowsHide: true,
      timeout: 8000,
    });
    if (probe.status !== 0 || probe.error)
      throw new Error(
        `Encoder preflight failed: ${probe.stderr?.toString() || probe.error || probe.status}`,
      );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

type Command = [string, ...string[]];

// The caller owns a fresh, private directory and promotes the partial file
// only after capture, the TUI and all privacy checks have succeeded.
export async function encode(dir: string, source: Command, encoder: Command, ready: () => void) {
  const options = { cwd: dir, windowsHide: true };
  const log = (text: string) => appendFileSync(join(dir, "capture.log"), text);
  const partial = join(dir, "partial.mp4");
  if (existsSync(partial)) throw new Error("Recording directory not empty");
  const cap = spawn(source[0], source.slice(1), { ...options, stdio: ["ignore", "pipe", "pipe"] });
  const enc = spawn(encoder[0], encoder.slice(1), {
    ...options,
    stdio: ["pipe", "ignore", "pipe"],
  });
  let started = false;
  const status = (process: ChildProcess, name: string) =>
    new Promise<void>((resolve, reject) => {
      process.once("error", reject);
      process.once("exit", (code, signal) => {
        if (code !== 0) reject(new Error(`${name} exited ${code ?? signal}`));
      });
      process.once("close", (code, signal) => {
        log(`${name} closed ${code ?? signal}\n`);
        if (code !== 0 || !started) reject(new Error(`${name} unsuccessful`));
        else resolve();
      });
    });
  const closed = [cap, enc].map(
    (child) => new Promise<void>((resolve) => child.once("close", () => resolve())),
  );
  const stream = pipeline(cap.stdout, enc.stdin);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let headline = "";
  const failure = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Capture timeout")), 20000);
    cap.stderr.on("error", reject);
    enc.stderr.on("error", reject);
    cap.stderr.on("data", (data) => {
      log(String(data));
      if (started) return;
      headline += String(data);
      if (headline.includes("\n")) {
        if (headline.trim() !== "READY") return reject(new Error("Invalid capture handshake"));
        started = true;
        ready();
      }
    });
    enc.stderr.on("data", (data) => log(String(data)));
  });
  try {
    await Promise.race([Promise.all([status(cap, "WGC"), status(enc, "ffmpeg"), stream]), failure]);
  } catch (error) {
    for (const child of [cap, enc]) if (child.exitCode === null && !child.signalCode) child.kill();
    await Promise.allSettled([...closed, stream]);
    rmSync(partial, { force: true });
    log(`${error}\n`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

if (import.meta.main) {
  const [mode, ffmpeg, hwnd, pid] = process.argv.slice(2);
  try {
    if (mode === "probe") preflight(ffmpeg, process.cwd());
    else if (mode === "capture" && /^\d+$/.test(hwnd) && /^\d+$/.test(pid)) {
      await encode(
        process.cwd(),
        ["./record.exe", hwnd, pid],
        [ffmpeg, ...encoderArgs("partial.mp4")],
        () => process.stdout.write("READY\n"),
      );
    } else throw new Error("Expected probe or capture with owned window and PID");
  } catch (error) {
    appendFileSync("capture.log", `${error}\n`);
    process.exitCode = 1;
  }
}
