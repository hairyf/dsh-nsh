import { spawnSync } from "node:child_process";

// NSH 0.11.1 can close git archive's pipe before git finishes writing tar
// padding. Retry only that empty diagnostic, preserving every other failure.
for (let attempt = 0; attempt < 2; attempt++) {
  const result = spawnSync("nsh", ["check", "."], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  if (result.status === 0) break;
  const diagnostic = (result.stdout + result.stderr).trimEnd();
  if (attempt || !/error git archive [0-9a-f]{40}:$/.test(diagnostic))
    process.exit(result.status ?? 1);
  console.warn("Retrying interrupted NSH dependency extraction");
}
