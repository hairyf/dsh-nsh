import { cleanup, computed, reduceMotion, signal, untracked } from "nsh";

// Pace only appended text. History, corrections and completed messages are immediate.
export function streamText(source: () => string, identity: () => string, enabled: () => boolean) {
  let id = untracked(identity), target = untracked(source), shown = target;
  const frame = signal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }
  cleanup(stop);
  const display = computed(() => {
    const next = source(), key = identity();
    const smooth = enabled() && !reduceMotion();
    frame();
    if (smooth && id === key && next === target) return shown;
    const append = smooth && key === id && next.startsWith(target);
    target = next;
    id = key;
    if (!append) {
      stop();
      shown = next;
      return shown;
    }
    // Snapshots are cumulative. The unseen suffix is the queue; arrivals never
    // reset the frame clock or trigger a Markdown render on their own.
    if (timer !== undefined || shown === target) return shown;
    timer = setInterval(() => {
      const remaining = target.length - shown.length;
      const step = Math.min(32, Math.ceil(remaining / 8));
      // Bound backlog after a stall instead of typing through a whole replay.
      let end = Math.max(shown.length + step, target.length - 256);
      if (end < target.length && /[\uDC00-\uDFFF]/.test(target[end])) end++;
      shown = target.slice(0, end);
      frame.update(n => n + 1);
      if (end >= target.length) stop();
    }, 20);
    return shown;
  });
  return display;
}
