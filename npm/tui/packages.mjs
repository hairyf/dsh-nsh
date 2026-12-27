import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Public identity. A scoped name also scopes all six platform packages.
export const name = "dsh-nsh";
export const command = name.split("/").at(-1);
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
export const root = fileURLToPath(new URL("../../", import.meta.url));
export const app = JSON.parse(readFileSync(join(root, "nsh.json"), "utf8"));
// NSH executable_name() strips punctuation, unlike the output directory.
const host = app.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
export const executable = host + (process.platform === "win32" ? ".exe" : "");

export function checkVersion(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "Expected X.Y.Z");
  assert(version.split(".").every((part) => Number.isSafeInteger(Number(part))));
  return version;
}

export function manifest(version, platform) {
  const base = {
    name: platform ? `${name}-${platform}` : name,
    version: checkVersion(version),
    description: `DSH NSH terminal client${platform ? ` (${platform})` : ""}`,
    license: "MIT",
    repository: { type: "git", url: repository, directory: "npm/tui" },
  };
  if (platform) {
    assert(Object.hasOwn(runners, platform), `Unsupported platform: ${platform}`);
    const [os, cpu] = platform.split("-");
    return {
      ...base,
      os: [os],
      cpu: [cpu],
      main: `app/${host}${os === "win32" ? ".exe" : ""}`,
      files: ["app"],
    };
  }
  return {
    ...base,
    engines: { node: ">=18" },
    bin: { [command]: "launcher.cjs" },
    files: ["launcher.cjs"],
    optionalDependencies: Object.fromEntries(
      Object.keys(runners).map((key) => [`${name}-${key}`, version]),
    ),
  };
}

// Only fixed arguments: npm is a .cmd script in standard Windows Node distributions.
export function npm(cwd, args) {
  const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] };
  return process.platform === "win32"
    ? execFileSync("cmd.exe", ["/d", "/c", "npm", ...args], options)
    : execFileSync("npm", args, options);
}

export function pack(out, version, bundle) {
  const pkg = manifest(version, bundle ? target : undefined);
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(resolve(out, "stage-"));
  try {
    return stage(work, pkg, bundle);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function stage(work, pkg, bundle) {
  if (bundle) {
    const info = JSON.parse(readFileSync(join(bundle, "nsh/app.json"), "utf8"));
    assert.equal(info.id, app.id);
    assert.equal(info.version, pkg.version);
    for (const file of [executable, "nsh/bundle.nshc", "nsh/capabilities.json"]) {
      const stat = statSync(join(bundle, file));
      assert(stat.isFile() && stat.size, `Empty or invalid ${file}`);
    }
    cpSync(bundle, join(work, "app"), { recursive: true });
  } else {
    const source = readFileSync(new URL("launcher.cjs", import.meta.url), "utf8");
    writeFileSync(join(work, "launcher.cjs"), source.replaceAll("\r\n", "\n"));
    writeFileSync(
      join(work, "README.md"),
      `# DSH NSH TUI\n\nInstall with \`npm install -g ${name} --include=optional\`, then run \`${command}\`. Supports Linux (glibc), macOS and Windows on x64 and arm64.\n`,
    );
  }
  chmodSync(join(work, pkg.main ?? "launcher.cjs"), 0o755);
  copyFileSync(join(root, "LICENSE"), join(work, "LICENSE"));
  writeFileSync(join(work, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  const [tarball] = JSON.parse(
    npm(work, ["pack", "--json", "--ignore-scripts", "--offline", "--pack-destination", ".."]),
  );
  // Fail closed if npm packlist silently drops any NSH resources.
  const expected = readdirSync(work, { recursive: true })
    .filter((file) => statSync(join(work, file)).isFile())
    .map((file) => file.replaceAll("\\", "/"));
  assert.deepEqual(tarball.files.map(({ path }) => path).sort(), expected.sort());
  console.log(`Packed ${tarball.filename} (${tarball.size} bytes, ${tarball.files.length} files)`);
  return tarball.filename;
}
