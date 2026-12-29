import { expect, test } from "bun:test";
import {
  monitorLatency,
  signalBars,
  type SshLatency,
  type SshStatus,
} from "../../app/features/ssh-workspace/latency";

test("only completed SSH round trips light the bars", () => {
  expect([0, 60, 61, 150, 151, 300, 301, 4500].map(signalBars)).toEqual([4, 4, 3, 3, 2, 2, 1, 1]);
  for (const value of [
    undefined,
    "measuring",
    "timeout",
    "unavailable",
    NaN,
    -2,
    Infinity,
  ] as const)
    expect(signalBars(value)).toBe(0);
});

function fixture() {
  let now = 0;
  const timers = new Map<() => void, number>();
  function after(ms: number, run: () => void) {
    timers.set(run, now + ms);
    return () => {
      timers.delete(run);
    };
  }
  function advance(ms: number) {
    const target = now + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1] - b[1])[0];
      if (!next || next[1] > target) break;
      timers.delete(next[0]);
      now = next[1];
      next[0]();
    }
    now = target;
  }
  const probes: ((value: SshStatus) => void)[] = [];
  const values: SshLatency[] = [];
  const stop = monitorLatency(
    () => new Promise<SshStatus>((resolve) => probes.push(resolve)),
    (value) => values.push(value),
    after,
  );
  return { advance, timers, stop, values, probes };
}

test("busy workspaces never turn a skipped probe into a fast result, and old samples expire", async () => {
  const f = fixture();
  expect(f.values).toEqual(["measuring"]);
  f.probes[0]({ latencyMs: 225 });
  await Promise.resolve();
  f.advance(10000);
  for (let i = 1; i <= 10; i++) {
    f.probes[i]({ busy: true });
    await Promise.resolve();
    expect(f.values.at(-1)).toBe(225);
    f.advance(2000);
  }
  expect(f.values.at(-1)).toBe("unavailable");
  f.probes[11]({ latencyMs: 39 });
  await Promise.resolve();
  expect(f.values.at(-1)).toBe(39);
  f.stop();
  expect(f.timers.size).toBe(0);
});

test("a slow reply clears the display without overlapping requests or disconnecting", async () => {
  const f = fixture();
  f.advance(5000);
  expect(f.values.at(-1)).toBe("timeout");
  f.advance(40000);
  expect(f.probes.length).toBe(1);
  f.probes[0]({ latencyMs: 45000 });
  await Promise.resolve();
  expect(f.values.at(-1)).toBe("timeout");
  f.advance(10000);
  f.probes[1]({ latencyMs: 110 });
  await Promise.resolve();
  expect(f.values.at(-1)).toBe(110);
  f.advance(10000);
  f.stop();
  f.probes[2]({ latencyMs: 1 });
  await Promise.resolve();
  expect(f.values.at(-1)).toBe(110);
  expect(f.timers.size).toBe(0);
});
