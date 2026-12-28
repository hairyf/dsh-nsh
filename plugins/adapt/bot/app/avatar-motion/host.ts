// DS-Bot e818174f1 (Apache-2.0), mobile/src/ui/avatar/host.ts on NSH.
import { cleanup, effect, lifecycle, reduceMotion, windowSize, type ViewRef } from "nsh";
import { Clock, LiveMark, type Signals } from "./clock";

let active: Signals | undefined;
export const clock = new Clock({
  now: () => performance.now(),
  frame: (fn) => requestAnimationFrame(fn),
  cancelFrame: (id) => cancelAnimationFrame(id as number),
  after: (fn, ms) => setTimeout(fn, ms),
  cancel: (id) => clearTimeout(id as number),
  listen(signals) {
    active = signals;
    return () => { active = undefined; };
  },
});
clock.setPrefs({ motion: "lively" });

export function noteInput() {
  active?.input();
}

// Scroll positions don't invalidate onLayout. Coalesce measurements, never poll.
const checks = new Set<() => void>();
let pending: number | undefined;
export function noteAvatarScroll() {
  noteInput();
  if (!checks.size || pending !== undefined || lifecycle() === "background") return;
  pending = requestAnimationFrame(() => {
    pending = undefined;
    for (const check of checks) check();
  });
}

export function observeMark(mark: LiveMark, view: ViewRef) {
  let revision = 0;
  function measure() {
    const ticket = ++revision;
    if (lifecycle() === "background") return;
    const { width, height } = windowSize();
    void view.measure().then((layout) => {
      if (ticket !== revision || !checks.has(measure)) return;
      const pos = layout?.pagePosition;
      mark.setVisible(!!pos && pos.x < width && pos.y < height && pos.x + mark.size > 0 && pos.y + mark.size > 0);
    });
  }
  checks.add(measure);
  effect(() => {
    const shown = lifecycle() !== "background";
    active?.reduceMotion(reduceMotion());
    active?.shown(shown);
    if (shown) measure();
    else {
      revision++;
      if (pending !== undefined) cancelAnimationFrame(pending);
      pending = undefined;
    }
  });
  cleanup(() => {
    checks.delete(measure);
    if (!checks.size && pending !== undefined) {
      cancelAnimationFrame(pending);
      pending = undefined;
    }
    mark.destroy();
  });
  return measure;
}
