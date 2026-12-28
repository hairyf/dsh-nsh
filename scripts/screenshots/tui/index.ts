import { mkdir, rm } from "node:fs/promises";
import { watch } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runNsh } from "../shared";

// wt.exe may hand off to an existing Windows Terminal process, so its exit is
// not a completion signal. The demo atomically publishes its own result file.
async function terminal(dir: string, id: string) {
  const wt = Bun.which("wt.exe");
  if (!wt) throw new Error("Install Windows Terminal with the Command Prompt profile");
  let watcher: ReturnType<typeof watch> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      watcher = watch(dir, (_, name) => {
        if (name === "finished") resolve();
      });
      watcher.on("error", reject);
      timeout = setTimeout(() => reject(new Error("Windows Terminal demo timed out")), 20000);
      const child = Bun.spawn(
        [
          wt,
          "-w",
          "new",
          "--size",
          "161,46",
          "new-tab",
          "-p",
          "{0caa0dad-35be-5f56-a8ff-afceeeaa6101}",
          "-d",
          import.meta.dir,
          "--title",
          "dsh-nsh",
          "--useApplicationTitle",
          "cmd.exe",
          "/d",
          "/c",
          "bun",
          "window.ts",
          id,
        ],
        { stdout: "ignore", stderr: "ignore" },
      );
      void child.exited.then((code) => {
        if (code) reject(new Error(`wt.exe exited with ${code}`));
      });
    });
    const result = await Bun.file(join(dir, "finished")).text();
    if (result !== "ok") throw new Error(result);
  } finally {
    clearTimeout(timeout);
    watcher?.close();
  }
}

export async function capture(out: string): Promise<void> {
  if (process.platform !== "win32") throw new Error("TUI screenshots require Windows Terminal");
  const id = crypto.randomUUID();
  const dir = join(tmpdir(), `dsh-tui-${id}`);
  await mkdir(dir);
  try {
    await runNsh(join(import.meta.dir, "scene.ts"), dir, "tui");
    await terminal(dir, id);
    for (const name of ["cmd.png", "tui-home.png"]) {
      await Bun.write(join(out, name), Bun.file(join(dir, name)));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
