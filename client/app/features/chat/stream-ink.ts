import { cleanup, computed, lifecycle, reduceMotion, signal } from "nsh";
import { revealSchedule } from "./stream-text";
import { alpha } from "../../../components/gallery-ui/index";

// The offsets come from the displayed text, not Markdown source bytes. A
// repaired delimiter, rewritten snapshot or inactive stream must not re-ink
// anything already visible. Only arrivals within this short window survive.
export function streamInk(enabled: () => boolean, ink: () => string) {
  const duration = 300;
  let schedule = revealSchedule();
  const clock = signal(0);
  let frame: number | undefined;
  let previous: string | undefined = "";
  let arrivals: { start: number; end: number; time: number }[] = [];
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    arrivals = [];
    schedule = revealSchedule();
  }
  cleanup(stop);
  function colors(text: string) {
    const start = previous?.length ?? 0;
    // An append may extend the preceding grapheme across packet boundaries.
    // Don't put a color boundary inside it, even on builds without Intl.
    const append = previous !== undefined && text.startsWith(previous);
    const joined =
      start > 0 &&
      text.length > start &&
      (/[\uD800-\uDBFF\u200D]$/.test(previous!) ||
        /^[\u200D\p{Mark}\p{Regional_Indicator}\p{Emoji_Modifier}]/u.test(text.slice(start)));
    previous = text;
    if (!append || joined || text.length - start > 600) {
      stop();
      return [];
    }
    const now = Math.max(clock(), performance.now());
    if (text.length > start) arrivals.push(...schedule(text.slice(start), start, now));
    arrivals = arrivals.filter((a) => now - a.time < duration);
    if (!arrivals.length) return [];
    if (frame === undefined)
      frame = requestAnimationFrame((t) => {
        frame = undefined;
        clock.set(t);
      });
    const color = ink();
    return arrivals.map(({ start, end, time }) => {
      const remaining = 1 - Math.max(0, now - time) / duration;
      return { start, end, color: alpha(color, 1 - remaining * remaining) };
    });
  }
  return computed(() => {
    if (enabled() && !reduceMotion() && lifecycle() === "active") return colors;
    stop();
    previous = undefined;
    return undefined;
  });
}
