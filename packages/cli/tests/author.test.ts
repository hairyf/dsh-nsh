import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dshSlots } from "../../sdk/slots";

const repo = resolve(import.meta.dir, "../../..");
const cli = join(repo, "packages/cli/index.js");
const registry = join(repo, "scripts/developers.ts");
const read = (path: string) => readFileSync(path, "utf8").trim();
const id = "org.example.dsh.greeting";

function examples() {
  const slots = read(join(repo, "docs/extension-slots.md"));
  const adapters = read(join(repo, "docs/extension-adapters.md"));
  const blocks = (text: string) =>
    Array.from(text.matchAll(/```tsx?\s*([\s\S]+?)```/g), (m) => m[1]);
  const calls = Array.from(slots.matchAll(/`(add\(.*?\))`/g), (m) => m[1]);
  expect(calls.length).toBe(Object.keys(dshSlots).length);
  return [
    'import type { ExtensionContext } from "@dsh-nsh/sdk";',
    "export function mountSlots(ctx: ExtensionContext) {",
    ...blocks(slots),
    ...calls,
    "}",
    "export function mountAdapters(ctx: ExtensionContext) {",
    ...blocks(adapters),
    "}",
  ].join("\n");
}

test("external author builds both clients and applies for a scoped certificate", () => {
  const work = mkdtempSync(join(tmpdir(), "dsh-author-"));
  const keys = join(work, "keys");
  const plugin = join(work, "dsh-plugin-example");
  function run(cwd: string, args: string[], fail = false) {
    const cmd = args[0] === "bun" ? [process.execPath, ...args.slice(1)] : args;
    const result = Bun.spawnSync(cmd, { cwd, env: { ...process.env, DSH_NSH_KEYS: keys } });
    if (result.success === fail) throw Error(args.join(" ") + "\n" + result.stderr + result.stdout);
    return result.stdout.toString();
  }
  try {
    run(work, ["bun", cli, "create", plugin, "--local", repo, "--id", "dev.dshnsh.spoof"], true);
    run(work, ["bun", cli, "create", plugin, "--local", repo, "--id", id]);
    run(plugin, ["bun", "install", "--ignore-scripts"]);
    run(plugin, ["bun", "run", "build"]);
    writeFileSync(join(plugin, "client/Examples.tsx"), examples());
    run(plugin, ["nsh", "check", "client"]);
    run(plugin, ["bun", "run", "verify"]);
    const file = join(plugin, "client/index.nshpkg");
    const manifest = JSON.parse(read(join(plugin, "package.json")));
    expect(manifest.dshNsh.root).toBe(read(join(keys, "root.pub")));
    expect(manifest.files).toContain("client/index.nshpkg");
    const original = readFileSync(file);
    writeFileSync(join(plugin, "package.json"), JSON.stringify({ ...manifest, version: "1.0.1" }));
    run(plugin, ["bun", "run", "verify"], true);
    writeFileSync(join(plugin, "package.json"), JSON.stringify(manifest));
    const bad = Buffer.from(original);
    bad[bad.length - 1] ^= 1;
    writeFileSync(file, bad);
    run(plugin, ["bun", "run", "verify"], true);
    writeFileSync(file, original);
    run(plugin, [
      "bun",
      cli,
      "request",
      "--repository",
      "https://github.com/example/plugin",
      "--proof",
      "https://www.npmjs.com/package/dsh-plugin-example",
    ]);
    const host = join(work, "host");
    const dir = join(host, "plugins/developers");
    mkdirSync(dir, { recursive: true });
    cpSync(join(plugin, "developers", id), join(dir, id), { recursive: true });
    writeFileSync(join(dir, "verified.json"), "{}");
    writeFileSync(join(dir, "revoked.json"), "[]");
    run(work, ["nsh", "keygen", "project"]);
    writeFileSync(
      join(host, "nsh.json"),
      JSON.stringify({ extensions: { roots: [read(join(work, "project.pub"))] } }),
    );
    run(host, ["bun", registry, "check"]);
    run(host, ["bun", registry, "issue", id, join(keys, "root.secret")], true);
    run(host, ["bun", registry, "issue", id, join(work, "project.secret")]);
    run(host, ["bun", registry, "check"]);
    const cert = join(dir, id, "release.cert");
    run(plugin, ["bun", cli, "build", "--root", join(work, "project.pub"), "--cert", cert]);
    expect(JSON.parse(read(join(dir, "verified.json")))[id].package).toBe(manifest.name);
    writeFileSync(join(dir, "revoked.json"), JSON.stringify([read(join(keys, "release.pub"))]));
    run(host, ["bun", registry, "check"], true);
    run(host, ["bun", registry, "sync"]);
    expect(read(join(dir, "verified.json"))).toBe("{}");
    const forged = JSON.parse(read(cert));
    forged.body = "e30=";
    writeFileSync(cert, JSON.stringify(forged));
    run(host, ["bun", registry, "check"], true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 120000);

test("every DSH slot has a native outlet and a documented usage", () => {
  const names = new Set<string>();
  for (const file of new Bun.Glob("client/app/**/*.tsx").scanSync(repo)) {
    if (file.replaceAll("\\", "/").includes("/tests/")) continue;
    for (const [, name] of read(join(repo, file)).matchAll(/<Slot\s+name="([^"]+)"/g))
      names.add(name);
  }
  const documented = read(join(repo, "docs/extension-slots.md"));
  expect([...names].sort()).toEqual(Object.keys(dshSlots).sort());
  for (const name of names) expect(documented).toContain('name: "' + name + '"');
});
