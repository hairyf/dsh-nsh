import { test, expect } from "bun:test";
import { cellWidth } from "../../apps/tui/utils/cells";
import { miniWake, miniWakeWidth } from "../../apps/tui/status/mini-wake";
import {
  allocateBarColumns, attributeBarTokens, cacheField, contextBarBreakdown, contextBarColumns,
  contextBarReadout, contextPressureStep, formatContextUsage, formatTokens, inlineTokens,
  renderTpsGauge, renderTpsSparkline, tpsField,
} from "../../apps/tui/status/status-metrics";

const ctx = {
  systemTokens: 1, promptTokens: 1, assistantTokens: 1, thinkingTokens: 1, toolTokens: 1,
  totalTokens: 17, maxTokens: 100, percent: 17,
};

test("context weights divide the reported occupancy, never define it", () => {
  expect(attributeBarTokens(ctx)).toEqual([4, 4, 3, 3, 3]);
  expect(allocateBarColumns([100, 1, 1, 0, 0], 7)).toEqual([5, 1, 1, 0, 0]);
  expect(allocateBarColumns([100, 1, 1, 0, 0], 2)).toEqual([2, 0, 0, 0, 0]);
  for (let width = 0; width <= 160; width++) {
    const { used, unclassified, free } = contextBarColumns(ctx, width);
    expect(used.reduce((sum, size) => sum + size, 0) + unclassified).toBe(Math.round(width * 0.17));
    expect(free).toBe(width - Math.round(width * 0.17));
  }
  expect(contextBarColumns({ ...ctx, totalTokens: 120 }, 20).free).toBe(0);
});

test("unattributed usage stays one block; free readout and legend narrow independently", () => {
  const unknown = { ...ctx, systemTokens: 0, promptTokens: 0, assistantTokens: 0, thinkingTokens: 0, toolTokens: 0 };
  expect(contextBarColumns(unknown, 100)).toEqual({ used: [0, 0, 0, 0, 0], unclassified: 17, free: 83 });
  expect(contextBarBreakdown(unknown, 100, "used")).toBe("█used 17 · □free 83");
  expect(contextBarBreakdown(ctx, 45, "used")).toBe("█sys 4 ▓pr 4 ▒ast 3 ░th 3 ▌tl 3 □free 83");
  expect(contextBarReadout(ctx, 12)).toBe("17/100 17.0%");
  expect(contextBarReadout(ctx, 5)).toBe("17.0%");
  expect(contextBarReadout(ctx, 4)).toBe("");
  expect(contextPressureStep(80)).toBe("warning");
  expect(contextPressureStep(95)).toBe("error");
});

test("the compact/full context hover gauge preserves width and token precision", () => {
  const large = { ...ctx, totalTokens: 1000, maxTokens: 64000 };
  expect(formatTokens(1000000)).toBe("1.0M");
  expect(inlineTokens(1000000)).toBe("1m");
  expect(formatContextUsage(large, true)).toBe("1.6% (1.0k/64k)");
  expect(formatContextUsage(large, false)).toBe("1.0k/64k (1.6%)");
  expect(cellWidth(formatContextUsage(large, true, true))).toBe(cellWidth(formatContextUsage(large, true)));
  expect(formatContextUsage({ ...ctx, maxTokens: 0 }, true)).toBe("");
});

test("TPS uses eighth cells during streaming and the trailing 12 real samples at rest", () => {
  expect(renderTpsGauge(20, 20)).toBe("▕█████▌·····▏");
  expect(renderTpsSparkline([4, 4, 4])).toBe("▅▅▅");
  expect(renderTpsSparkline([1000, 0, 1, 2, 3, 4, 5, 6, 7, 7, 7, 7, 7])).toBe("▁▂▃▄▅▆▇█████");
  expect(tpsField({ tpsSamples: [], tpsCurrent: 0 }, false)).toBe("");
  expect(tpsField({ tpsSamples: [5, 10, 15], tpsCurrent: 15 }, false)).toBe("▁▅█ 15 tps");
});

test("request and session cache use the reducer's inclusive input and 80-column breakpoint", () => {
  const session = { inputTokens: 100, cacheHitRate: 50 };
  const request = { inputTokens: 40, cacheReadTokens: 30 };
  expect(cacheField("both", 80, session, request).text).toBe("75.0%/50.0%");
  expect(cacheField("both", 79, session, request).text).toBe("50.0%");
  expect(cacheField("both", 80, session).text).toBe("");
  expect(cacheField("session", 80, { inputTokens: 0, cacheHitRate: 0 }).text).toBe("");
});

test("mini wake clamps to real step count and raises failures", () => {
  expect([83, 84, 100, 120].map(miniWakeWidth)).toEqual([0, 8, 12, 16]);
  const step = { kind: "tool", status: "done", error: null, durationMs: 100 };
  expect(miniWake([], 120)).toBe("");
  expect(miniWake([step, { ...step, status: "error" }, { ...step, status: "running" }], 120)).toBe("▁▄▶");
});
