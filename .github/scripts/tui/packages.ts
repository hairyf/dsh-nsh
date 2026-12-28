import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  renameSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

export const root = resolve(import.meta.dirname, "../../..");
const sourceDir = join(root, "packages/tui");
export const workspace: {
  name: string;
  license: string;
  version: string;
  private: boolean;
  type: string;
  engines: { node: string };
  bin: Record<string, string>;
} = JSON.parse(readFileSync(join(sourceDir, "package.json"), "utf8"));
assert.equal(workspace.private, true, "Never publish the workspace directly");
export const { name } = workspace;
const launcher = "bin/index.js";
assert.deepEqual(workspace.bin, { dnsh: launcher, "dsh-nsh": launcher });
export const runners = {
  "linux-x64": "ubuntu-24.04",
  "linux-arm64": "ubuntu-24.04-arm",
  "darwin-x64": "macos-15-intel",
  "darwin-arm64": "macos-15",
  "win32-x64": "windows-2025",
  "win32-arm64": "windows-11-arm",
};
export const repository = "git+https://github.com/hairyf/dsh-nsh.git";
export const target = `${process.platform}-${process.arch}`;
export const app: { name: string; id: string; dependencies: Record<string, { path?: string }> } =
  JSON.parse(readFileSync(join(root, "nsh.json"), "utf8"));
// NSH executable_name() strips punctuation, unlike the output directory.
const host = app.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
export const executable = host + (process.platform === "win32" ? ".exe" : "");

export function checkVersion(version: string | undefined) {
  assert(version);
  assert.match(
    version,
    /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}(-alpha\.(0|[1-9]\d*))?$/,
    "Expected X.Y.Z or X.Y.Z-alpha.N",
  );
  assert(version.split(/-alpha\.|\./).every((part) => Number.isSafeInteger(Number(part))));
  return version;
}

export function platformName(key: string) {
  assert(Object.hasOwn(runners, key), `Unsupported platform: ${key}`);
  return `@${name}/${key}`;
}

export function tarballName(pkg: { name: string; version: string }) {
  return `${pkg.name.replace(/^@/, "").replace("/", "-")}-${pkg.version}.tgz`;
}

export function manifest(version: string, platform?: string) {
  const base = {
    name: platform === undefined ? name : platformName(platform),
    version: checkVersion(version),
    description: `DSH NSH terminal client${platform ? ` (${platform})` : ""}`,
    license: workspace.license,
    repository: {
      type: "git",
      url: repository,
      directory: "packages/tui",
    },
  };
  if (platform !== undefined) {
    const [os, cpu] = platform.split("-");
    return {
      ...base,
      os: [os],
      cpu: [cpu],
      ...(os === "linux" ? { libc: ["glibc"] } : {}),
      main: `app/${host}${os === "win32" ? ".exe" : ""}`,
      files: ["app"],
    };
  }
  return {
    ...base,
    type: workspace.type,
    engines: workspace.engines,
    bin: workspace.bin,
    files: [launcher],
    optionalDependencies: Object.fromEntries(
      Object.keys(runners).map((key) => [platformName(key), version]),
    ),
  };
}

// Only fixed arguments: npm is a .cmd script in standard Windows Node distributions.
export function npm(cwd: string, args: string[]) {
  const options = {
    cwd,
    encoding: "utf8" as const,
    stdio: ["ignore", "pipe", "inherit"] as ["ignore", "pipe", "inherit"],
  };
  return process.platform === "win32"
    ? execFileSync("cmd.exe", ["/d", "/c", "npm", ...args], options)
    : execFileSync("npm", args, options);
}

export function tuiAsset(version: string, platform: string) {
  return "dnsh-" + version + "-" + platform + ".tgz";
}

export function pack(out: string, version: string, bundle?: string, standalone = false) {
  const pkg = manifest(version, bundle ? target : undefined);
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(resolve(out, "stage-"));
  try {
    if (standalone && bundle && "main" in pkg) {
      const combined = {
        ...pkg,
        name,
        bin: workspace.bin,
        engines: workspace.engines,
        files: ["app", launcher],
      };
      const file = stage(work, combined, bundle);
      const asset = tuiAsset(version, target);
      renameSync(join(out, file), join(out, asset));
      return asset;
    }
    return stage(work, pkg, bundle);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function stage(work: string, pkg: ReturnType<typeof manifest>, bundle?: string) {
  if (bundle) {
    const info = JSON.parse(readFileSync(join(bundle, "nsh/app.json"), "utf8"));
    assert.equal(info.id, app.id);
    assert.equal(info.version, pkg.version);
    for (const file of [executable, "nsh/bundle.nshc", "nsh/capabilities.json"]) {
      const stat: import("node:fs").Stats = statSync(join(bundle, file));
      assert(stat.isFile() && stat.size, `Empty or invalid ${file}`);
    }
    cpSync(bundle, join(work, "app"), { recursive: true });
  }
  if (pkg.name === name) {
    const source = readFileSync(join(sourceDir, launcher), "utf8");
    mkdirSync(join(work, "bin"));
    writeFileSync(join(work, launcher), source.replaceAll("\r\n", "\n"));
    chmodSync(join(work, launcher), 0o755);
    if (!bundle)
      writeFileSync(
        join(work, "README.md"),
        `# DSH NSH TUI\n\nInstall with \`npm install -g ${name}@${pkg.version} --include=optional\`, then run \`dnsh\` or \`dsh-nsh\`. Supports Linux (glibc), macOS and Windows on x64 and arm64.\n`,
      );
  }
  const entry = "main" in pkg ? pkg.main : launcher;
  chmodSync(join(work, entry), 0o755);
  copyFileSync(join(root, "LICENSE"), join(work, "LICENSE"));
  writeFileSync(join(work, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  const [tarball]: { filename: string; size: number; files: { path: string; mode: number }[] }[] =
    JSON.parse(
      npm(work, ["pack", "--json", "--ignore-scripts", "--offline", "--pack-destination", ".."]),
    );
  assert.equal(tarball.filename, tarballName(pkg));
  // Unix hosts must remain executable inside the tarball, not just in staging.
  if (process.platform !== "win32") {
    const program = tarball.files.find(({ path }) => path === entry);
    assert(program && (program.mode & 0o111) === 0o111, "Missing executable mode in npm tarball");
  }
  // Fail closed if npm packlist silently drops any NSH resources.
  const expected = readdirSync(work, { recursive: true, encoding: "utf8" })
    .filter((file) => statSync(join(work, file)).isFile())
    .map((file) => file.replaceAll("\\", "/"));
  assert.deepEqual(tarball.files.map(({ path }) => path).sort(), expected.sort());
  console.log(`Packed ${tarball.filename} (${tarball.size} bytes, ${tarball.files.length} files)`);
  return tarball.filename;
}
