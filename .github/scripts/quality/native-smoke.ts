import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

type Report = {
  ok: boolean;
  summary: { total: number; passed: number; failed: number };
  files: { tests: { name: string; status: string; failure?: { message: string } }[] }[];
};

export function simulatorLaunchTimeout(target: string, report: Report) {
  const tests = report.files.flatMap((file) => file.tests);
  return (
    target === "ios" &&
    report.ok === false &&
    report.summary.total === 1 &&
    report.summary.failed === 1 &&
    report.summary.passed === 0 &&
    tests.length === 1 &&
    tests[0].name.startsWith("ios:") &&
    tests[0].status === "failed" &&
    tests[0].failure?.message ===
      'open("./device-restore.fixture.tsx"): the simulator did not launch the development host in 180 s'
  );
}

if (import.meta.main) {
  const target = process.env.TARGET;
  assert(target, "Missing native target");
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = spawnSync(
      "nsh",
      [
        "test",
        "--target",
        target,
        "--headless",
        "--filter",
        target + ":",
        "--reporter",
        "json",
        "client/app/tests/native-smoke.test.ts",
      ],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    if (result.error) throw result.error;
    process.stdout.write(result.stdout);
    const report: Report = JSON.parse(result.stdout);
    if (!attempt && result.status === 1 && simulatorLaunchTimeout(target, report)) {
      console.warn(
        "::warning::iOS simulator launch timed out. Retrying once with the compiled host.",
      );
      continue;
    }
    if (result.status !== 0) process.exit(result.status ?? 1);
    assert(
      report.ok && report.summary.failed === 0 && report.summary.passed > 0,
      "No successful native smoke run",
    );
    break;
  }
}
