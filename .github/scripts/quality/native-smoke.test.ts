import assert from "node:assert/strict";
import test from "node:test";
import { simulatorLaunchTimeout } from "./native-smoke.ts";

test("retry only a single iOS host launch timeout", () => {
  const failure = {
    message:
      'open("./device-restore.fixture.tsx"): the simulator did not launch the development host in 180 s',
  };
  const row = { name: "ios: draft", status: "failed", failure };
  const report = {
    ok: false,
    summary: { total: 1, passed: 0, failed: 1 },
    files: [{ tests: [row] }],
  };
  assert(simulatorLaunchTimeout("ios", report));
  assert(!simulatorLaunchTimeout("android", report));
  assert(!simulatorLaunchTimeout("ios", { ...report, files: [{ tests: [row, row] }] }));
  failure.message = "ERR_NSH_TEST_COVERED";
  assert(!simulatorLaunchTimeout("ios", report));
});
