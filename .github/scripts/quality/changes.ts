import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { plan } from "./plan.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });

function baseline(base?: string): string {
  // The rollout commit establishes the legacy debt. Subsequent commits in
  // that same PR/push are gated too. Manual runs compare the last commit.
  const workflow = ".github/workflows/ci.yml";
  if (base) {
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

export function changes(event = process.env.GITHUB_EVENT_NAME, previous = process.env.FORMAT_BASE) {
  // PRs check out GitHub's merge commit. Its first parent is the actual base
  // used for that merge, even when the payload still names an older base SHA.
  const before = event === "pull_request" ? git("rev-parse", "HEAD^1").trim() : previous;
  if (before && !/^[0-9a-f]{40}$/.test(before)) throw new Error("Invalid format base");
  // A force-push can leave the old head unreachable even with fetch-depth: 0.
  const available = before && git("rev-list", "-1", "--ignore-missing", before, "--").trim();
  const base = baseline(available);
  // Include deletions and both sides of renames in job selection.
  const changed = git("diff", "--no-renames", "--name-only", "-z", base, "HEAD")
    .split("\0")
    .filter(Boolean);
  return { base, changed, complete: !!available && base === available };
}

if (import.meta.main) {
  const { base, changed, complete } = changes();
  const { parseChange } = await import("../../../scripts/changes.ts");
  for (const file of changed) {
    if (file.startsWith("CHANGELOG/unreleased/") && existsSync(file)) {
      parseChange(readFileSync(file, "utf8"), file);
    }
  }
  const release =
    changed.includes("nsh.json") &&
    (!git("ls-tree", base, "--", "nsh.json") ||
      JSON.parse(git("show", base + ":nsh.json")).version !==
        JSON.parse(readFileSync("nsh.json", "utf8")).version);
  const tasks = plan(complete ? changed : undefined, release);
  const lines = [
    "## Checks since " + base.slice(0, 8),
    "",
    "| Change | Selected checks |",
    "| --- | --- |",
  ];
  if (!complete) lines.push("| Full run | All core suites and platforms |");
  for (const path of changed) {
    const affected = plan([path], release && path === "nsh.json");
    const checks = [
      affected.app && "App",
      affected.tui && "TUI",
      affected.rust && "Rust",
      ...affected.platforms,
      ...affected.packages,
    ].filter(Boolean);
    const label = path.replace(/[^a-zA-Z0-9_./-]/g, "?");
    lines.push("| " + label + " | " + (checks.join(", ") || "Lint and unit tests") + " |");
  }
  console.log(tasks);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.slice(0, 103).join("\n") + "\n");
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, "plan=" + JSON.stringify(tasks) + "\n");
}
