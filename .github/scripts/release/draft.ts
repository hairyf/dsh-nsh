import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { runners, tuiAsset } from "../tui/packages.ts";
import {
  archives,
  desktop,
  mobile,
  assetNames,
  exactEntries,
  verifyTag,
  type GitHubCLI,
} from "./release.ts";
import { appVersion, appTag, isAppAlpha } from "./version.ts";
import { formatNotes, fromLogs } from "./notes.ts";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const gh: GitHubCLI = (...args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 8 * 1024 * 1024,
  });
const output = (name: string, value: string) =>
  appendFileSync(process.env.GITHUB_OUTPUT!, `${name}=${value}\n`);

export function groups(version: string) {
  const result = new Map<string, string[]>();
  for (const [id, suffixes] of Object.entries({ ...desktop, ...mobile })) {
    result.set(id, [...assetNames({ [id]: suffixes }, version)]);
    if (id.startsWith("standard-")) {
      const [, os, arch] = id.split("-");
      const cpu = arch === "x64" ? "x86_64" : "aarch64";
      const archive = archives(version).desktop.find((file) => file.includes(`-${os}-${cpu}.`));
      assert(archive);
      result.set(`update-${os}-${arch}`, [archive]);
    }
  }
  for (const key of Object.keys(runners)) result.set(`dnsh-${key}`, [tuiAsset(version, key)]);
  return result;
}

export function missingTargets(version: string, present: ReadonlySet<string>) {
  const missing = new Set<string>();
  for (const [id, names] of groups(version)) {
    if (names.some((name) => !present.has(name))) missing.add(id.replace(/^update-/, "standard-"));
  }
  return [...missing];
}

export function releaseSource(version: string) {
  const tag = appTag(version);
  const sha = git("rev-parse", `refs/tags/${tag}^{commit}`);
  git("merge-base", "--is-ancestor", sha, "refs/remotes/origin/main");
  verifyTag({ tag, sha, version, manual: false }, gh);
  const at = (path: string) => git("show", `${sha}:${path}`);
  const app = JSON.parse(at("nsh.json"));
  assert.equal(app.version, version);
  assert.equal(app.updater.github, process.env.GITHUB_REPOSITORY);
  const changes = fromLogs(version, at("CHANGELOG/CHANGELOG.md"), at("CHANGELOG/CHANGELOG.EN.md"));
  const notes = (names?: ReadonlySet<string>) =>
    formatNotes(
      version,
      app.updater.github,
      changes,
      process.env.RELEASE_VISIBILITY === "public",
      names,
    );
  return { tag, sha, app, version, changes, notes };
}

type Source = ReturnType<typeof releaseSource> & { repair?: boolean };
type Asset = { id: number; name: string; size: number; state: string; digest: string };
type Draft = {
  id: number;
  draft: boolean;
  prerelease: boolean;
  tag_name: string;
  target_commitish: string;
  assets: Asset[];
};
export function valid(asset: Asset) {
  return asset.state === "uploaded" && asset.size > 0 && /^sha256:[a-f0-9]{64}$/.test(asset.digest);
}
export function inventory(source: Source, create = false): Draft {
  const { tag, version, sha, notes } = source;
  const matches = gh(
    "api",
    "repos/{owner}/{repo}/releases?per_page=100",
    "--paginate",
    "--jq",
    `.[] | select(.tag_name == "${tag}") | @json`,
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  assert(matches.length <= 1, `Duplicate release ${tag}`);
  const draft: Draft | undefined = matches[0] ? JSON.parse(matches[0]) : undefined;
  if (!draft && create) {
    gh(
      "release",
      "create",
      tag,
      "--draft",
      "--verify-tag",
      "--target",
      sha,
      ...(isAppAlpha(version) ? ["--prerelease", "--latest=false"] : []),
      "--title",
      tag,
      "--notes",
      notes().body,
    );
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return inventory(source);
      } catch (error) {
        if (attempt === 2) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
      }
    }
  }
  assert(draft, `Missing draft ${tag}`);
  if (source.repair) assert(!draft.draft, "Repair requires a published release");
  else assert(draft.draft, `${tag} has already been published`);
  assert.equal(draft.prerelease, isAppAlpha(version));
  assert.equal(draft.target_commitish, sha, "Draft must point at the exact tag commit");
  const expected = new Set([...groups(version).values()].flat().concat(archives(version).feed));
  for (const file of draft.assets)
    assert(expected.delete(file.name), `Unexpected or duplicate asset ${file.name}`);
  return draft;
}

export function upload(source: Source, files: string[]) {
  const draft = inventory(source);
  const feed = archives(source.version).feed;
  const pending = new Map<string, string>();
  for (const path of files) {
    const name = path.split(/[\\/]/).at(-1)!;
    if (source.repair) assert(feed.includes(name), "Only the signed feed can be refreshed");
    const existing = draft.assets.find((a) => a.name === name);
    // Preserve finished builds. Reconcile a partially uploaded feed with the new signature.
    if (existing && valid(existing) && !feed.includes(name)) continue;
    const stat = lstatSync(path);
    assert(stat.isFile() && stat.size > 0 && !pending.has(name), `Invalid file: ${name}`);
    const digest = "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex");
    if (existing && valid(existing) && existing.digest === digest) continue;
    if (existing) gh("api", `repos/{owner}/{repo}/releases/assets/${existing.id}`, "-X", "DELETE");
    pending.set(name, digest);
    gh("release", "upload", source.tag, path);
  }
  if (!pending.size) return;
  const after = inventory(source);
  for (const [name, digest] of pending) {
    const file = after.assets.find((a) => a.name === name);
    assert(file && valid(file) && file.digest === digest, `Invalid uploaded asset: ${name}`);
  }
}

export function artifactFiles(version: string, root: string) {
  const allowed = groups(version);
  // download-artifact unpacks a single match directly into the destination.
  const entries = readdirSync(root, { withFileTypes: true });
  if (entries.some((entry) => entry.isFile())) {
    const group = [...allowed.values()].find((names) => names.includes(entries[0].name));
    assert(group, `Unexpected artifact ${entries[0].name}`);
    exactEntries(root, group);
    return group.map((name) => join(root, name));
  }
  const files = [];
  for (const { name: group } of entries) {
    const names = allowed.get(group);
    assert(names, `Unexpected artifact ${group}`);
    const dir = join(root, group);
    exactEntries(dir, names);
    files.push(...names.map((name) => join(dir, name)));
  }
  assert(files.length);
  return files;
}

export function contributors(source: Source) {
  const tags = git(
    "tag",
    "--merged",
    source.sha,
    "--list",
    "v*.*.*",
    "--sort=-version:refname",
  ).split("\n");
  const previous = tags.find((t) => t !== source.tag && /^v\d+\.\d+\.\d+(?:-alpha\.\d+)?$/.test(t));
  const query = previous
    ? "compare/" + previous + "..." + source.sha + "?per_page=100"
    : "commits?sha=" + source.sha + "&per_page=100";
  const filter = (previous ? ".commits[]" : ".[]") + '|.author|select(.type=="User")|.login';
  const authors = gh("api", "repos/{owner}/{repo}/" + query, "--paginate", "--jq", filter)
    .trim()
    .split(/\s+/)
    .filter((s) => /^[\w-]+$/.test(s));
  return [...new Set(authors)].map((s) => "@" + s).join(" ");
}

function prepare() {
  const input = process.env.REQUESTED_VERSION?.trim().replace(/^v/, "");
  const current = JSON.parse(readFileSync("nsh.json", "utf8")).version;
  const version = appVersion(input || current);
  const tag = appTag(version);
  const exists = git("tag", "--list", tag);
  if (process.env.GITHUB_EVENT_NAME === "workflow_dispatch") assert(input, "Enter a version");
  else {
    const before = JSON.parse(git("show", process.env.BEFORE + ":nsh.json")).version;
    if (before === current) {
      output("skip", "true");
      return;
    }
  }
  if (!exists) {
    if (version !== current) {
      assert(input && process.env.GITHUB_EVENT_NAME === "workflow_dispatch");
      execFileSync("bun", ["run", "release", version], {
        stdio: "inherit",
        env: { ...process.env, RELEASE_TO_MAIN: "true" },
      });
    } else {
      // Validate the merged release PR before creating the protected tag.
      fromLogs(
        version,
        git("show", "HEAD:CHANGELOG/CHANGELOG.md"),
        git("show", "HEAD:CHANGELOG/CHANGELOG.EN.md"),
      );
      git("push", "origin", `HEAD:refs/tags/${tag}`);
    }
    git("fetch", "origin", "main", `refs/tags/${tag}:refs/tags/${tag}`);
  }
  const source = releaseSource(version);
  if (process.env.GITHUB_EVENT_NAME === "push") assert.equal(source.sha, process.env.GITHUB_SHA);
  inventory(source, true);
  output("version", version);
  output("sha", source.sha);
}

export function matrix(version: string, present: ReadonlySet<string>) {
  const missing = missingTargets(version, present);
  const include = missing
    .filter((id) => !id.startsWith("mobile-"))
    .map((id) => {
      const [flavor, platform, arch] = id.split("-");
      const target = platform.replace("windows", "win32").replace("macos", "darwin") + "-" + arch;
      // Keep desktop packaging on its original image and spread ARM64 jobs across pools.
      const runner =
        id === "dnsh-darwin-arm64" ? "macos-26" : runners[target as keyof typeof runners];
      assert(runner);
      return { id, flavor, platform, arch, target, runner };
    });
  return {
    include,
    android: missing.includes("mobile-android"),
    ios: missing.includes("mobile-ios"),
  };
}

if (import.meta.main) {
  const command = process.argv[2];
  if (command === "prepare") prepare();
  else {
    const source = releaseSource(appVersion(process.env.VERSION));
    const { version, sha, tag } = source;
    assert.equal(sha, process.env.RELEASE_SHA);
    if (command === "upload")
      upload(source, artifactFiles(version, join(process.env.RUNNER_TEMP!, "assets")));
    else if (command === "recover") {
      const runId = process.env.RECOVER_RUN;
      assert(runId && /^\d+$/.test(runId));
      const run = JSON.parse(gh("api", `repos/{owner}/{repo}/actions/runs/${runId}`));
      assert.equal(run.path, ".github/workflows/release.yml");
      assert.equal(run.status, "completed");
      assert.equal(run.head_repository.full_name, process.env.GITHUB_REPOSITORY);
      if (run.event === "workflow_dispatch") {
        assert.equal(run.head_branch, "main");
        assert.equal(run.display_title, "Release " + version);
        git("merge-base", "--is-ancestor", sha, run.head_sha);
        git("merge-base", "--is-ancestor", run.head_sha, "refs/remotes/origin/main");
        const artifacts = JSON.parse(
          gh("api", `repos/{owner}/{repo}/actions/runs/${runId}/artifacts?per_page=100`),
        );
        if (
          artifacts.artifacts.some(
            (a: { name: string; expired: boolean }) => a.name === "staging-android" && !a.expired,
          )
        )
          output("staging", runId);
      } else {
        assert.equal(run.event, "push");
        assert.equal(run.head_branch, tag);
        assert.equal(run.head_sha, sha);
      }
    } else if (command === "verify") console.log("Verified release tag", tag, sha);
    else {
      const draft = inventory(source);
      const present = new Set(draft.assets.filter(valid).map((file) => file.name));
      const { include, android, ios } = matrix(version, present);
      console.log("Remaining targets", missingTargets(version, present));
      if (command === "ready")
        assert(
          !include.length && !android && !ios,
          `Draft incomplete. Run Release with version ${version} to resume.`,
        );
      else {
        assert.equal(command, "plan");
        output("matrix", JSON.stringify({ include }));
        output("native", String(include.length > 0));
        output("android", String(android));
        output("ios", String(ios));
      }
    }
  }
}
