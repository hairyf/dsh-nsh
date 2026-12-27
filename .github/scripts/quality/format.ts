import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative, toNamespacedPath } from "node:path";

const options = { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 } as const;
const git = (...args: string[]) => execFileSync("git", args, options);
// Run the installed Node CLI directly. On Linux, `bun run` adds a stderr
// diagnostic even for the expected --list-different exit code of 1.
const oxfmt = "node_modules/oxfmt/bin/oxfmt";

export function clientDifferences(...paths: string[]): string[] {
  return differences(process.execPath, oxfmt, "--list-different", ...paths);
}

// Both formatters return 1 for differences. Never treat diagnostics, missing
// tools, or an empty failure as a list of legacy formatting differences.
function differences(command: string, ...args: string[]): string[] {
  const { status, stdout, stderr, error } = spawnSync(command, args, options);
  if (error) throw error;
  if (status === 0) return [];
  if (status !== 1 || stderr || !stdout.trim()) {
    throw new Error(`${command} exited ${status}: ${stderr || stdout}`);
  }
  return stdout.trimEnd().split(/\r?\n/);
}

// Both diffs have the checked-out source on their '+' side. Git gives us
// one-based line ranges; a pure insertion by the formatter has a zero-width
// source range, so check its boundary too.
export function firstOverlap(changes: string, formatting: string): number | undefined {
  const ranges = (patch: string): [start: number, end: number][] =>
    Array.from(patch.matchAll(/^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/gm), ([, start, count]) => [
      Number(start),
      Number(start) + Number(count ?? 1) - 1,
    ]);
  const edits = ranges(changes);
  for (const [start, end] of ranges(formatting)) {
    for (const [from, to] of edits) {
      if (from > to) continue;
      if (start <= to && Math.max(start, end) >= from) return Math.max(start, from);
    }
  }
}

function baseline(): string {
  // The rollout commit establishes the legacy debt. Subsequent commits in
  // that same PR/push are gated too. Manual runs compare the last commit.
  const workflow = ".github/workflows/ci.yml";
  const base = process.env.FORMAT_BASE;
  if (base && !/^0+$/.test(base)) {
    if (!/^[0-9a-f]{40}$/.test(base)) throw new Error("Invalid format base");
    if (git("ls-tree", base, "--", workflow)) return base;
  } else if (
    git("rev-list", "--count", "-2", "HEAD").trim() === "2" &&
    git("ls-tree", "HEAD^", "--", workflow)
  ) {
    return "HEAD^";
  }
  const first = git("log", "--reverse", "--diff-filter=A", "--format=%H", "--", workflow).split(
    "\n",
  )[0];
  if (!first) throw new Error(`No Git history for ${workflow}`);
  console.log(`Initial rollout: taking existing formatting differences at ${first} as baseline.`);
  return first;
}

function check(): void {
  const base = baseline();
  const rust = differences("cargo", "fmt", "--all", "--", "--check", "--files-with-diff");
  const client = clientDifferences("client", "plugins/adapt");
  const debt = new Set(
    [...rust, ...client].map((file) =>
      relative(toNamespacedPath(process.cwd()), toNamespacedPath(file)).replaceAll("\\", "/"),
    ),
  );
  console.log(
    `Full scan: ${rust.length} Rust and ${client.length} client/plugin files differ from formatting.`,
  );
  console.log(
    `Enforcing new files and added/modified lines since ${base}; ci.yml and CI scripts are checked in full.`,
  );
  const changed = git("diff", "--no-renames", "--name-only", "-z", base, "HEAD").split("\0");
  for (const file of changed.filter((path) => debt.has(path))) {
    const changes = git("diff", "--no-renames", "-U0", base, "HEAD", "--", file);
    const input = readFileSync(file);
    const formatted = file.endsWith(".rs")
      ? execFileSync("rustfmt", ["--edition", "2024"], { ...options, input })
      : execFileSync(process.execPath, [oxfmt, `--stdin-filepath=${file}`], { ...options, input });
    const diff = spawnSync("git", ["diff", "--no-index", "-U0", "-", file], {
      ...options,
      input: formatted,
    });
    if (diff.status !== 1 || !diff.stdout)
      throw new Error(`Cannot reproduce formatting diff for ${file}: ${diff.stderr}`);
    const line = firstOverlap(changes, diff.stdout);
    if (line) {
      console.error(
        `${file}:${line}: format changed lines with ${file.endsWith(".rs") ? "rustfmt" : "oxfmt"}`,
      );
      process.exitCode = 1;
    }
  }
}

if (import.meta.main) check();
