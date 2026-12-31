import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dshSlots } from "../../../client/inject/dsh-slots";

const repo = resolve(import.meta.dir, "../../..");
const registry = join(repo, "scripts/check-verified.ts");
const read = (path: string) => readFileSync(path, "utf8").trim();
const guide = read(join(repo, "docs/extensions.md"));
const id = "org.example.dsh.greeting";

function examples() {
  const slots = guide.split("## DSH 原生槽位参考")[1].split("## 宿主维护")[0];
  const adapters = guide.split("## App 与终端")[1].split("## DSH 原生槽位参考")[0];
  const blocks = (text: string) =>
    Array.from(text.matchAll(/```tsx?\s*([\s\S]+?)```/g), (m) => m[1]);
  const calls = Array.from(slots.matchAll(/`(add\(.*?\))`/g), (m) => m[1]);
  expect(calls.length).toBe(Object.keys(dshSlots).length);
  return [
    ...blocks(guide.split("## 签名与打包")[0]),
    'import type { ExtensionContext } from "@dsh-nsh/extensions";',
    "export function mountSlots(ctx: ExtensionContext) {",
    ...blocks(slots),
    ...calls,
    "}",
    "export function mountAdapters(ctx: ExtensionContext) {",
    ...blocks(adapters),
    "}",
  ].join("\n");
}

function run(cwd: string, args: string[], fail = false) {
  const cmd = args[0] === "bun" ? [process.execPath, ...args.slice(1)] : args;
  const result = Bun.spawnSync(cmd, { cwd });
  if (result.success === fail) throw Error(args.join(" ") + "\n" + result.stderr + result.stdout);
  return result.stdout.toString();
}

test("the published types and official NSH commands work outside the workspace", () => {
  const work = mkdtempSync(join(tmpdir(), "dsh-author-"));
  const plugin = join(work, "plugin");
  try {
    const archive = join(work, "types.tgz");
    run(join(repo, "packages/extensions"), ["bun", "pm", "pack", "--filename", archive]);
    cpSync(join(repo, "plugins/adapt/extension-example"), plugin, {
      recursive: true,
      filter: (path) =>
        !/[\\/](node_modules|\.nsh|.*\.secret|root\.pub|index\.nshpkg|bun\.lock)$/.test(path),
    });
    const path = join(plugin, "package.json");
    const manifest = JSON.parse(read(path));
    manifest.devDependencies["@dsh-nsh/extensions"] = "file:../types.tgz";
    writeFileSync(path, JSON.stringify(manifest));
    run(plugin, ["bun", "install", "--ignore-scripts"]);
    const installed = join(plugin, "node_modules/@dsh-nsh/extensions");
    expect(JSON.parse(read(join(installed, "package.json"))).license).toBe("MIT");
    expect(read(join(installed, "LICENSE"))).toBe(read(join(repo, "packages/extensions/LICENSE")));
    writeFileSync(join(plugin, "Examples.tsx"), examples());
    run(plugin, ["nsh", "check", "."]);
    for (const key of ["root", "release", "other"]) run(work, ["nsh", "keygen", key]);
    run(work, [
      "nsh",
      "certify",
      "--root",
      "root.secret",
      "--key",
      "release.pub",
      "--apps",
      id,
      "-o",
      "release.cert",
    ]);
    cpSync(join(work, "root.pub"), join(plugin, "root.pub"));
    run(plugin, [
      "nsh",
      "publish",
      ".",
      "--extension",
      "--host",
      "dev.dshnsh.app",
      "--api",
      "1.0",
      "--key",
      "../release.secret",
      "--cert",
      "../release.cert",
      "-o",
      "index.nshpkg",
    ]);
    const verify = ["nsh", "verify", "index.nshpkg", "--root"];
    run(plugin, [...verify, "root.pub"]);
    run(plugin, [...verify, "../other.pub"], true);
    const files = run(plugin, ["bun", "pm", "pack", "--dry-run"]);
    for (const file of ["index.nshpkg", "index.js", "cordis.patch.yml", "nsh.json", "root.pub"])
      expect(files).toContain(file);
    expect(files).not.toContain(".secret");
    const file = join(plugin, "index.nshpkg");
    const bad = readFileSync(file);
    bad[bad.length - 1] ^= 1;
    writeFileSync(file, bad);
    run(plugin, [...verify, "root.pub"], true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 120000);

test("a developer can add plugins without certifying pending IDs or accepting an unrelated root", () => {
  const host = mkdtempSync(join(tmpdir(), "dsh-verified-"));
  const directory = join(host, "plugins/verified");
  const author = join(directory, "alice");
  const index = join(directory, "verified.json");
  const cert = join(author, "release.cert");
  const check = ["bun", registry];
  const extra = "org.example.dsh.notes";
  const plugin = {
    id,
    name: "dsh-plugin-greeting",
    repository: "https://github.com/alice/plugin",
    proof: "https://www.npmjs.com/package/dsh-plugin-greeting",
  };
  const record = { github: "alice", name: "Alice", plugins: [plugin] };
  const submit = () => writeFileSync(join(author, "developer.json"), JSON.stringify(record));
  function issue(root: string, ...apps: string[]) {
    rmSync(cert, { force: true });
    run(host, [
      "nsh",
      "certify",
      "--root",
      root + ".secret",
      "--key",
      "release.pub",
      ...apps.flatMap((app) => ["--apps", app]),
      "-o",
      cert,
    ]);
  }
  try {
    mkdirSync(author, { recursive: true });
    writeFileSync(index, "{}");
    writeFileSync(join(directory, "revoked.json"), "[]");
    for (const key of ["project", "other", "release"]) run(host, ["nsh", "keygen", key]);
    writeFileSync(
      join(host, "nsh.json"),
      JSON.stringify({ extensions: { roots: [read(join(host, "project.pub"))] } }),
    );
    cpSync(join(host, "release.pub"), join(author, "release.pub"));
    submit();
    run(host, check);
    issue("other", id);
    run(host, check, true);
    issue("project", "org.example.*");
    run(host, check, true);
    issue("project", id);
    run(host, [...check, "--write"]);
    record.plugins.push({ ...plugin, id: extra });
    submit();
    run(host, check, true);
    record.plugins[1].name = "dsh-plugin-notes";
    submit();
    run(host, check);
    expect(Object.keys(JSON.parse(read(index)))).toEqual([id]);
    issue("project", id, extra);
    run(host, [...check, "--write"]);
    run(host, check);
    expect(Object.keys(JSON.parse(read(index)))).toEqual([id, extra]);
    writeFileSync(
      join(directory, "revoked.json"),
      JSON.stringify([read(join(host, "release.pub"))]),
    );
    run(host, check, true);
    run(host, [...check, "--write"]);
    expect(read(index)).toBe("{}");
    const forged = JSON.parse(read(cert));
    forged.body = "e30=";
    writeFileSync(cert, JSON.stringify(forged));
    run(host, check, true);
  } finally {
    rmSync(host, { recursive: true, force: true });
  }
}, 120000);

test("every DSH slot has a native outlet and a documented usage", () => {
  const names = new Set<string>();
  for (const file of new Bun.Glob("client/app/**/*.tsx").scanSync(repo)) {
    if (file.replaceAll("\\", "/").includes("/tests/")) continue;
    for (const [, name] of read(join(repo, file)).matchAll(/<Slot\s+name="([^"]+)"/g))
      names.add(name);
  }
  expect([...names].sort()).toEqual(Object.keys(dshSlots).sort());
  for (const name of names) expect(guide).toContain('name: "' + name + '"');
});
