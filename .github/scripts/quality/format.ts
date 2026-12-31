import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative, toNamespacedPath } from "node:path";

import { changes } from "./changes.ts";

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

export function renamedPaths(status: string) {
  const fields = status.split("\0");
  const originals = new Map<string, string>();
  for (let i = 0; i + 2 < fields.length; i += 3) {
    originals.set(fields[i + 2], fields[i + 1]);
  }
  return originals;
}

function check(): void {
  const { base, changed } = changes();
  const renames = renamedPaths(
    git("diff", "--find-renames", "--diff-filter=R", "--name-status", "-z", base, "HEAD"),
  );
  const rust = differences("cargo", "fmt", "--all", "--", "--check", "--files-with-diff");
  const client = clientDifferences("client", "plugins/builtin", "examples/extension");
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
  for (const file of changed.filter((path) => debt.has(path))) {
    const previous = renames.get(file);
    const changes = previous
      ? git("diff", "-U0", base + ":" + previous, "HEAD:" + file)
      : git("diff", "--no-renames", "-U0", base, "HEAD", "--", file);
    if (!changes) continue;
    const input = readFileSync(file);
    const formatted = file.endsWith(".rs")
      ? execFileSync("rustfmt", ["--edition", "2024"], { ...options, input })
      : execFileSync(process.execPath, [oxfmt, `--stdin-filepath=${file}`], { ...options, input });
    const diff = spawnSync("git", ["diff", "--no-index", "-U0", "-", file], {
      ...options,
      input: formatted,
    });
    // On Windows Git can normalize a CRLF-only difference away.
    if (
      diff.status === 0 &&
      input.toString().replaceAll("\r\n", "\n") === formatted.replaceAll("\r\n", "\n")
    )
      continue;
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
