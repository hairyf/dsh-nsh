import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dir, "..");
const assets = join(root, "docs/assets");
const groups = {
  app: [
    "desktop-home",
    "phone-home",
    "chat",
    "desktop",
    "review",
    "phone",
    "bot",
    "tablet",
    "model-picker",
    "providers",
  ],
  browser: ["browser-permission", "browser-pointer", "browser-stop"],
  supermesh: ["supermesh-overview", "supermesh-board"],
  tui: ["cmd", "tui-home"],
};
type Group = keyof typeof groups;

const help = `Usage: bun run screenshots [group ... | --compose] [--motion]

  No arguments   Capture all groups and rebuild the static images.
  Groups         ${Object.keys(groups).join(", ")} (example: bun run screenshots app browser)
  --compose      Skip capture; use the existing PNGs without NSH.
  --motion       Also render the workspace animation and poster.
  -h, --help     Show this help.

See docs/screenshots.md for prerequisites.`;

async function capture(group: Group, out: string) {
  console.log(`Capturing ${group}…`);
  await mkdir(out);
  const scene = await import(`./screenshots/${group}/index.ts`);
  await scene.capture(out);

  // Decode every expected PNG before replacing any original. Only these names
  // are published; temporary sheets, traces and terminal frames stay private.
  const { default: sharp } = await import("sharp");
  for (const name of groups[group]) {
    const file = join(out, `${name}.png`);
    if (!(await lstat(file)).isFile()) throw new Error(`Invalid capture: ${name}.png`);
    const image = sharp(await readFile(file), { failOn: "warning" });
    const { format, width, height } = await image.metadata();
    if (format !== "png") throw new Error(`Not a PNG: ${name}.png`);
    if (name === "tablet" && width <= height)
      throw new Error("Expected a landscape tablet capture");
    const { channels } = await image.stats();
    if (channels.every((channel) => channel.min === channel.max)) {
      throw new Error(`Blank capture: ${name}.png`);
    }
  }
}

async function compose(name: string) {
  console.log(`Building ${name}…`);
  const args =
    name === "gallery"
      ? ["packages/video/scripts/gallery.ts"]
      : ["run", "--cwd", "packages/video", name];
  const child = Bun.spawn([process.execPath, ...args], {
    cwd: root,
    env: { ...process.env, REUSE_FRAMES: "0" },
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${name} failed (exit ${code})`);
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      compose: { type: "boolean" },
      motion: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) return console.log(help);
  if (values.compose && positionals.length) throw new Error("Use --compose without capture groups");
  for (const group of positionals) {
    if (!Object.hasOwn(groups, group)) throw new Error(`Unknown group: ${group}\n${help}`);
  }
  const selected = (
    values.compose ? [] : positionals.length ? [...new Set(positionals)] : Object.keys(groups)
  ) as Group[];

  // Keep staging on the destination volume so each PNG can be renamed in place.
  const stage = await mkdtemp(join(assets, ".screenshots-"));
  try {
    const originals = new Map<string, string>();
    for (const group of selected) {
      const out = join(stage, group);
      await capture(group, out);
      for (const name of groups[group])
        originals.set(`screens/${name}.png`, join(out, `${name}.png`));
    }

    // The package compositors write in place. Preserve the previous set if a
    // subsequent command fails, including on a checkout with missing outputs.
    const products = [
      ...["home", "terminal", "tests", "bot", "chat", "desktop", "review"].map(
        (name) => `gallery/${name}.webp`,
      ),
      "showcase.webp",
      "models.webp",
      "browser.webp",
      "supermesh.webp",
    ];
    if (values.motion) products.push("workspace.png", "workspace.webp");
    const backups = new Map<string, string | undefined>();
    for (const path of [...originals.keys(), ...products]) {
      const dest = join(assets, path);
      const backup = join(stage, `backup-${backups.size}`);
      const exists = await Bun.file(dest).exists();
      if (exists) await copyFile(dest, backup);
      backups.set(dest, exists ? backup : undefined);
    }
    try {
      for (const [path, file] of originals) await rename(file, join(assets, path));
      for (const task of ["gallery", "showcase", "features"]) await compose(task);
      if (values.motion) await compose("workspace");
      for (const path of products) {
        if (!Bun.file(join(assets, path)).size) throw new Error(`Missing or empty output: ${path}`);
      }
    } catch (error) {
      for (const [dest, backup] of backups) {
        if (backup) await rename(backup, dest);
        else await rm(dest, { force: true });
      }
      throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error("screenshots:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
