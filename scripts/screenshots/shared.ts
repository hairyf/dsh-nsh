import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import sharp from "sharp";

export async function crop(
  src: string,
  dest: string,
  [left, top, width, height]: [number, number, number, number],
): Promise<void> {
  await sharp(src).extract({ left, top, width, height }).png({ compressionLevel: 9 }).toFile(dest);
}

// Keep crop coordinates stable across Windows display scales. A different
// viewport is a capture error, not something to stretch into the right shape.
export async function normalize(file: string, width: number, height: number): Promise<void> {
  const image = sharp(await readFile(file), { failOn: "warning" });
  const meta = await image.metadata();
  if (
    meta.format !== "png" ||
    Math.abs(meta.width * height - width * meta.height) * 100 > width * meta.height
  ) {
    throw new Error(
      `${basename(file)}: expected a ${width}×${height} PNG, got ${meta.width}×${meta.height} ${meta.format}`,
    );
  }
  if (meta.width === width && meta.height === height) return;

  const temp = `${file}.${crypto.randomUUID()}.png`;
  try {
    await image.resize(width, height, { fit: "fill" }).png({ compressionLevel: 9 }).toFile(temp);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function runNsh(
  entry: string,
  out: string,
  target: "windows" | "tui" = "windows",
): Promise<void> {
  // NSH treats a plain .ts path as an app, not a test. Keep the transient runner
  // beside the scene so relative imports and open("./fixture.tsx") still work.
  const scene = await readFile(entry, "utf8");
  const output = JSON.stringify(resolve(out).replaceAll("\\", "/"));
  const source = scene.replaceAll(/(["'])__OUTPUT__\1/g, () => output);
  if (source === scene) throw new Error(`${basename(entry)} needs a quoted "__OUTPUT__"`);

  const home = await mkdtemp(join(tmpdir(), "dsh-screenshot-"));
  const runner = join(dirname(entry), `.capture-${crypto.randomUUID()}.test.ts`);
  try {
    await writeFile(runner, source, { flag: "wx" });
    const args = ["nsh", "test", runner, "--target", target, "--offline"];
    if (target === "windows") args.push("--headless");
    const child = Bun.spawn(args, {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...process.env, DSH_HOME: home },
      stdout: "inherit",
      stderr: "inherit",
    });
    const code = await child.exited;
    if (code !== 0)
      throw new Error(`NSH ${target} capture failed (${basename(entry)}, exit ${code})`);
  } finally {
    await Promise.all([rm(runner, { force: true }), rm(home, { recursive: true, force: true })]);
  }
}
