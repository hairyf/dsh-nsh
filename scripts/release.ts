import { versionBump } from "bumpp";
import configBump from "../bump.config";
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

async function release() {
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
  const direct = process.env.RELEASE_TO_MAIN === "true";
  if (direct) {
    assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  } else {
    assert.equal(git("branch", "--show-current"), "main", "Release from main");
    execFileSync("gh", ["auth", "status", "--active"], { stdio: "ignore" });
  }
  assert(!git("status", "--porcelain"), "Commit and push pending work first");
  git("fetch", "origin", "main", "--tags");
  const head = git("rev-parse", "HEAD");
  assert.equal(git("rev-parse", "origin/main"), head, "Sync main before releasing");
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
  const previous = JSON.parse(read("packages/dsh-nsh/package.json")).version;
  function replace(file: string, pattern: RegExp, replacement: string, count = 1) {
    const source = writes.get(file) ?? read(file);
    assert.equal(source.match(pattern)?.length, count, `Unexpected version metadata in ${file}`);
    writes.set(file, source.replace(pattern, replacement));
  }
  replace("nsh.json", /^  "version": ".*",$/gm, `  "version": "${version}",`);
  replace("nsh.json", /^  "build": \d+,$/gm, `  "build": ${mobileBuild(version)},`);
  assert.equal(previous, config.version);
  const lock = read("bun.lock");
  let nextLock = lock;
  for (const pkgName of ["dsh-nsh", "dsh-nsh-link"]) {
    const marker = `"name": "${pkgName}",\n      "version": "${previous}"`;
    assert(nextLock.includes(marker), `Run bun install to sync the ${pkgName} workspace`);
    nextLock = nextLock.replace(marker, marker.replace(previous, version));
  }
  writes.set("bun.lock", nextLock);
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
  const paths = [
    ...writes.keys(),
    ...files,
    "packages/dsh-nsh/package.json",
    "packages/dsh-nsh-link/package.json",
  ];
  const originals = new Map(paths.filter((p) => existsSync(p)).map((p) => [p, readFileSync(p)]));
  const branch = "release/" + tag;
  if (!direct) {
    // bumpp cleans up the local branch on failure, including a pre-existing branch.
    assert(!git("branch", "--list", branch), `Local branch ${branch} already exists`);
    assert(
      !git("ls-remote", "--heads", "origin", branch),
      `Remote branch ${branch} already exists`,
    );
  }
  const body =
    "Release " +
    tag +
    " (" +
    previous +
    " → " +
    version +
    ").\n\n" +
    notes.body.split("**Download based on your OS:**")[0].trimEnd();
  try {
    await versionBump({
      ...configBump,
      currentVersion: previous,
      release: version,
      push: !direct,
      pr: direct ? false : { ...(configBump.pr as object), body: () => body },
      execute(operation) {
        assert.equal(JSON.parse(read("packages/dsh-nsh/package.json")).version, version);
        assert.equal(JSON.parse(read("packages/dsh-nsh-link/package.json")).version, version);
        for (const [path, text] of writes) writeFileSync(path, text);
        for (const path of files) unlinkSync(path);
        git("add", "--", ...paths);
        operation.update({ updatedFiles: paths });
      },
    });
    if (direct) {
      git("tag", tag);
      git("push", "--atomic", "origin", "HEAD:refs/heads/main", "refs/tags/" + tag);
    } else {
      const url = execFileSync("gh", ["pr", "view", branch, "--json", "url", "--jq", ".url"], {
        encoding: "utf8",
      }).trim();
      assert(url, "Pull request was not created");
      console.log("Release PR: " + url);
    }
  } catch (error) {
    if (git("rev-parse", "HEAD") === head && git("status", "--porcelain", "--", ...paths)) {
      git("reset", "--quiet", "HEAD", "--", ...paths);
      for (const [path, bytes] of originals) writeFileSync(path, bytes);
      for (const path of writes.keys())
        if (!originals.has(path) && existsSync(path)) unlinkSync(path);
    }
    throw error;
  }
}
if (import.meta.main) await release();
