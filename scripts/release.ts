import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { groupNotes, formatNotes, fromLogs } from "../.github/scripts/release/notes.ts";
import { archives } from "../.github/scripts/release/release.ts";
import { mobileBuild } from "../.github/scripts/release/mobile.ts";
import { windowsVersions } from "../.github/scripts/package-windows/version.ts";
import { parseChange, pending } from "./changes";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

export function nextVersion(current: string, bump?: string) {
  const [base, alpha] = current.split("-alpha.");
  const [major, minor, patch] = base.split(".").map(Number);
  const bumps = new Map([
    ["major", [major + 1, 0, 0].join(".")],
    ["minor", [major, minor + 1, 0].join(".")],
    ["patch", [major, minor, patch + 1].join(".")],
    ["stable", base],
  ]);
  const version = bump
    ? (bumps.get(bump) ?? bump)
    : alpha
      ? base + "-alpha." + (Number(alpha) + 1)
      : bumps.get("patch")!;
  windowsVersions(version);
  assert(mobileBuild(version) > mobileBuild(current), "Expected a newer version");
  return version;
}

function release() {
  const { values, positionals } = parseArgs({
    options: { "dry-run": { type: "boolean" } },
    allowPositionals: true,
  });
  assert(
    positionals.length <= 1,
    "Usage: bun run release [stable|patch|minor|major|X.Y.Z] [--dry-run]",
  );
  const config = JSON.parse(read("nsh.json"));
  const version = nextVersion(config.version, positionals[0]);
  const tag = `v${version}`;
  const files = existsSync(pending)
    ? readdirSync(pending, { withFileTypes: true })
        .filter((file) => file.name.endsWith(".md"))
        .map((file) => {
          assert(file.isFile(), `Invalid change: ${file.name}`);
          return `${pending}/${file.name}`;
        })
        .sort()
    : [];
  assert(files.length, "No changes. Run bun run changes first.");
  const data = { version, changes: files.map((path) => parseChange(read(path), path)) };
  const notes = formatNotes(
    version,
    config.updater.github,
    data,
    true,
    new Set([
      ...archives(version).tui,
      `DSH.NSH_${version}.apk`,
      `DSH.NSH_${version}.unsigned.ipa`,
    ]),
  );
  if (values["dry-run"]) return console.log(notes.body);
  assert.equal(git("branch", "--show-current"), "main", "Release from main");
  assert(!git("status", "--porcelain"), "Commit and push pending work first");
  git("fetch", "origin", "main", "--tags");
  const head = git("rev-parse", "HEAD");
  git("merge-base", "--is-ancestor", "origin/main", head);
  assert(!git("tag", "--list", tag), `${tag} already exists`);
  const writes = new Map<string, string>();
  const notesByLang = groupNotes(version, data);
  for (const lang of ["zh", "en"] as const) {
    const path = lang === "zh" ? "CHANGELOG/CHANGELOG.md" : "CHANGELOG/CHANGELOG.EN.md";
    const [heading, ...history] = existsSync(path) ? read(path).split("\n") : [];
    const title = heading || (lang === "zh" ? "# 更新日志" : "# Changelog");
    const section = notesByLang[lang].replace(/^## /gm, "### ");
    writes.set(
      path,
      `${title}\n\n## ${tag}
${new Date().toISOString().slice(0, 10)}\n\n${section}\n\n${history.join("\n").trimStart()}`,
    );
  }
  const previous = JSON.parse(read("packages/tui/package.json")).version;
  function replace(file: string, pattern: RegExp, replacement: string, count = 1) {
    const source = writes.get(file) ?? read(file);
    assert.equal(source.match(pattern)?.length, count, `Unexpected version metadata in ${file}`);
    writes.set(file, source.replace(pattern, replacement));
  }
  replace("nsh.json", /^  "version": ".*",$/gm, `  "version": "${version}",`);
  replace("nsh.json", /^  "build": \d+,$/gm, `  "build": ${mobileBuild(version)},`);
  replace("packages/tui/package.json", /^  "version": ".*",$/gm, `  "version": "${version}",`);
  const lock = read("bun.lock");
  const marker = `"name": "dsh-nsh",\n      "version": "${previous}"`;
  assert(lock.includes(marker), "Run bun install to sync the TUI workspace");
  writes.set("bun.lock", lock.replace(marker, marker.replace(previous, version)));
  // NSH resolves the local crate with a stable-only wildcard requirement.
  if (!version.includes("-alpha.")) {
    replace("Cargo.toml", /^version = ".*"$/gm, `version = "${version}"`);
    replace(
      "Cargo.lock",
      /^(name = "(?:dsh-native|dsh-nsh-server)"\nversion = )".*"$/gm,
      `$1"${version}"`,
      2,
    );
    replace("nsh.lock", /("name": "dsh-native",\n\s*"version": )".*"/g, `$1"${version}"`);
  }
  fromLogs(
    version,
    writes.get("CHANGELOG/CHANGELOG.md")!,
    writes.get("CHANGELOG/CHANGELOG.EN.md")!,
  );
  const paths = [...writes.keys(), ...files];
  const originals = new Map(paths.filter((p) => existsSync(p)).map((p) => [p, readFileSync(p)]));
  let committed = false;
  try {
    for (const [path, text] of writes) writeFileSync(path, text, { flag: "w" });
    for (const path of files) unlinkSync(path);
    git("add", "--", ...paths);
    git("commit", "-m", `chore(release): ${tag}`);
    committed = true;
    git("tag", tag);
    git("push", "--atomic", "origin", "HEAD:refs/heads/main", `refs/tags/${tag}`);
  } catch (error) {
    if (!committed && git("rev-parse", "HEAD") === head) {
      git("reset", "--quiet", "HEAD", "--", ...paths);
      for (const [path, bytes] of originals) writeFileSync(path, bytes);
      for (const path of writes.keys())
        if (!originals.has(path) && existsSync(path)) unlinkSync(path);
    } else
      console.error(
        `Local release commit kept. Check ${tag} and retry git push --atomic origin main refs/tags/${tag}`,
      );
    throw error;
  }
  console.log(`https://github.com/${config.updater.github}/actions`);
}
if (import.meta.main) release();
