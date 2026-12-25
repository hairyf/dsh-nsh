import type { TrajectoryStep } from "../../../shared/contracts/models";

export function miniWakeWidth(columns: number) {
  return columns >= 120 ? 16 : columns >= 100 ? 12 : columns >= 84 ? 8 : 0;
}

// Chat.tsx projects the footer on the sequence axis, not wall-clock time.
// Adapt wave.ts's own-duration buckets and MiniWake's log floor/p95 scaling
// to the flat trajectory steps the NSH service supplies.
export function miniWake(steps: readonly Pick<TrajectoryStep, "durationMs" | "status" | "kind" | "error">[], columns: number): string {
  const width = Math.min(steps.length, miniWakeWidth(columns));
  if (!width) return "";
  const buckets = Array.from({ length: width }, () => ({ weight: 0, running: false, failed: false }));
  steps.forEach((step, index) => {
    const x = index / Math.max(1, steps.length - 1);
    const bucket = buckets[Math.min(width - 1, Math.floor(x * width))];
    if (step.kind !== "turn" && step.kind !== "step") bucket.weight += step.durationMs + 120;
    if (step.status === "running") bucket.running = true;
    if (step.status === "error" || step.kind === "retry" || step.error) bucket.failed = true;
  });
  const weights = buckets.map((slot) => slot.weight).filter((weight) => weight > 0).sort((a, b) => a - b);
  const floor = Math.log1p(weights[0] ?? 0);
  const peak = Math.log1p(weights[Math.floor(weights.length * 0.95)] ?? 1);
  const span = Math.max(1e-6, peak - floor);
  return buckets.map((bucket) => {
    if (bucket.running) return "▶";
    const level = Math.round((Math.log1p(bucket.weight) - floor) / span * 7);
    return "▁▂▃▄▅▆▇█"[Math.min(7, Math.max(bucket.failed ? 3 : 0, level))];
  }).join("");
}
