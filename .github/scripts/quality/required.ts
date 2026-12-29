import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import type { plan } from "./plan.ts";
import { platforms, packages } from "./targets.ts";

type Job = { name: string; conclusion: string | null; html_url?: string; failed?: string };
type Results = Record<string, string>;

export function verify(tasks: ReturnType<typeof plan>, results: Results, jobs: Job[]) {
  const selected: Record<string, boolean> = {
    changes: true,
    lint: true,
    unit: true,
    app: tasks.app,
    tui: tasks.tui,
    rust: tasks.rust,
    nsh: tasks.app || tasks.tui,
    platforms: tasks.platforms.length > 0,
    packages: tasks.packages.length > 0,
  };
  const issues: string[] = [];
  for (const [id, run] of Object.entries(selected)) {
    assert.equal(typeof run, "boolean", "Missing plan for " + id);
    if (results[id] !== (run ? "success" : "skipped")) {
      issues.push(
        id + " was " + (results[id] || "missing") + (run ? " (required)" : " (not selected)"),
      );
    }
  }
  for (const [group, ids, targets] of [
    ["Platforms", tasks.platforms, platforms],
    ["Packages", tasks.packages, packages],
  ] as const) {
    assert(Array.isArray(ids));
    for (const id of ids) {
      const target = targets.find((row) => row.id === id);
      assert(target, "Unknown target " + id);
      const name = group + " / " + target.name + (id.startsWith("mobile-") ? " / build" : "");
      const job = jobs.find((job) => job.name === name);
      if (job?.conclusion !== "success")
        issues.push(name + " was " + (job?.conclusion ?? "missing"));
    }
  }
  return issues;
}

if (import.meta.main) {
  const needs: Record<string, { result: string }> = JSON.parse(process.env.NEEDS!);
  const results = Object.fromEntries(Object.entries(needs).map(([id, job]) => [id, job.result]));
  const tasks = process.env.PLAN && JSON.parse(process.env.PLAN);
  const jobs: Job[] = JSON.parse(
    execFileSync(
      "gh",
      [
        "api",
        "repos/{owner}/{repo}/actions/runs/" +
          process.env.GITHUB_RUN_ID +
          "/jobs?filter=latest&per_page=100",
        "--jq",
        '[.jobs[] | {name,conclusion,html_url,failed:([.steps[]?|select(.conclusion=="failure")|.name][0])}]',
      ],
      { encoding: "utf8" },
    ),
  );
  const issues = tasks ? verify(tasks, results, jobs) : ["Changes did not produce a plan"];
  const lines = ["## " + (issues.length ? "Checks failed" : "All selected checks passed"), ""];
  for (const job of jobs.filter(
    (j) => j.conclusion === "failure" || j.conclusion === "cancelled",
  )) {
    lines.push("- [" + job.name + "](" + job.html_url + ") " + (job.failed ?? job.conclusion));
  }
  for (const issue of issues) {
    lines.push("- " + issue);
    console.error("::error::" + issue);
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY!, lines.join("\n") + "\n");
  if (issues.length) process.exitCode = 1;
}
