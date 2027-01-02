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

const slotGuide = guide.split("## DSH 原生槽位参考")[1];

function slotNames(cell: string) {
  const [first, ...suffixes] = cell.replaceAll("`", "").split(" / ");
  const group = first.match(/\{([^}]+)\}/);
  if (group) return group[1].split(",").map((part) => first.replace(group[0], part));
  const parts = first.split(".");
  return [
    first,
    ...suffixes.map((suffix) => {
      for (let i = parts.length; i >= 0; i--) {
        const name = [...parts.slice(0, i), suffix].join(".");
        if (Object.hasOwn(dshSlots, name)) return name;
      }
      throw Error("Unknown slot in " + cell);
    }),
  ];
}

function slotExamples() {
  const examples = new Map<string, string>();
  for (const row of slotGuide.split("\n")) {
    if (!row.startsWith("| `")) continue;
    const [, cell, types, details] = row.split("|").map((value) => value.trim());
    const labels = types.split(" / ");
    const keys = Array.from(details.matchAll(/`(key: [^`]+)`/g), (m) => m[1]);
    const select = details.match(/`(select: [^`]+)`/)?.[1];
    for (const [index, name] of slotNames(cell).entries()) {
      if (!Object.hasOwn(dshSlots, name)) throw Error("Unknown slot " + name);
      if (examples.has(name)) throw Error("Duplicate slot " + name);
      const { kind, scope } = dshSlots[name as keyof typeof dshSlots];
      const label = labels.length === 1 ? labels[0] : labels[index];
      expect([kind, scope, kind + "·" + scope], name).toContain(label);
      const key = keys.length === 1 ? keys[0] : keys[index];
      if ((kind === "keyed" && !key) || (kind === "chain" && !select))
        throw Error("Missing example for " + name);
      const options = [`name: "${name}" satisfies SlotName`];
      if (kind === "list" || kind === "hoc") options.push('id: "demo", order: 20');
      if (kind === "chain" && select) options.push(select);
      if ((kind === "keyed" || kind === "hoc") && key) options.push(key);
      const component = kind === "hoc" ? "Wrap" : kind === "chain" ? "Match" : "Mark";
      examples.set(name, `add({ ${options.join(", ")} }, ${component});`);
    }
  }
  return examples;
}

function writeExamples(plugin: string) {
  const blocks = Array.from(guide.matchAll(/```tsx?\s*([\s\S]+?)```/g), (m) => m[1]);
  expect(blocks).toHaveLength(4);
  const [entry, dependencies, adapters, slots] = blocks;
  writeFileSync(join(plugin, "Entry.tsx"), entry);
  writeFileSync(join(plugin, "Dependencies.tsx"), dependencies);
  writeFileSync(
    join(plugin, "Examples.tsx"),
    [
      'import type { ExtensionContext, SlotName } from "@dsh-nsh/extensions";',
      "export function mountAdapters(ctx: ExtensionContext) {",
      adapters,
      "}",
      "export function mountSlots(ctx: ExtensionContext) {",
      slots,
      ...slotExamples().values(),
      "}",
    ].join("\n"),
  );
}

function run(cwd: string, args: string[], fail = false) {
  const cmd = args[0] === "bun" ? [process.execPath, ...args.slice(1)] : args;
  const result = Bun.spawnSync(cmd, { cwd });
  if (result.success === fail) throw Error(args.join(" ") + "\n" + result.stderr + result.stdout);
  return result.stdout.toString();
}

test("built-in production modules use the external registration contract", () => {
  for (const path of new Bun.Glob("plugins/builtin/**/*.{ts,tsx}").scanSync(repo)) {
    const relative = path.replaceAll("\\", "/");
    if (relative.includes("/tests/") || /\.(test|fixture)\.tsx?$/.test(relative)) continue;
    const source = read(join(repo, path));
    expect(source, relative).not.toMatch(/client\/(?:inject|registry)\//);
    if (relative.endsWith("/apply.ts")) expect(source, relative).toContain("@dsh-nsh/extensions");
  }
});

test("the published types and official NSH commands work outside the workspace", () => {
  const work = mkdtempSync(join(tmpdir(), "dsh-author-"));
  const plugin = join(work, "plugin");
  try {
    const archive = join(work, "types.tgz");
    run(join(repo, "packages/extensions"), ["bun", "pm", "pack", "--filename", archive]);
    cpSync(join(repo, "examples/extension"), plugin, {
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
    writeExamples(plugin);
    // Use the real command, controller and TUI outside the app's declaration merges.
    const kernel = join(repo, "plugins/builtin/kernel");
    const target = join(plugin, "client/kernel");
    cpSync(join(kernel, "shared"), join(target, "shared"), { recursive: true });
    cpSync(join(kernel, "meta.ts"), join(target, "meta.ts"));
    mkdirSync(join(target, "tui"));
    cpSync(join(kernel, "tui/index.ts"), join(target, "tui/index.ts"));
    writeFileSync(
      join(plugin, "Kernel.ts"),
      [
        'import type { DshNshAPI } from "@dsh-nsh/extensions";',
        'import { apply } from "./client/kernel/shared/apply";',
        'export const activate = (api: DshNshAPI) => api.onEnabled("dsh-third-kernel", apply);',
      ].join("\n"),
    );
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
  const outlets = ["client/app/**/*.tsx", "plugins/builtin/*/app/**/*.tsx"];
  for (const file of outlets.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync(repo)])) {
    if (file.replaceAll("\\", "/").includes("/tests/") || file.endsWith(".fixture.tsx")) continue;
    for (const [, name] of read(join(repo, file)).matchAll(/<Slot\s+name="([^"]+)"/g))
      names.add(name);
  }
  expect([...names].sort()).toEqual(Object.keys(dshSlots).sort());
  expect([...slotExamples().keys()].sort()).toEqual(Object.keys(dshSlots).sort());
});
