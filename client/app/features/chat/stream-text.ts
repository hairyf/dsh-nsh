import { cleanup, lifecycle, linkedSignal, reduceMotion, untracked } from "nsh";

const segmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

// Only segment the pending suffix. Native builds without Intl still need to
// keep surrogate pairs, marks, emoji modifiers, flags and joiners together.
function advance(text: string, at: number, step: number) {
  if (at + step >= text.length) return text.length;
  const tail = text.slice(at);
  const parts =
    segmenter?.segment(tail) ??
    tail.matchAll(
      /\r\n|\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200D.[\p{Mark}\p{Emoji_Modifier}]*)*/gsu,
    );
  for (const part of parts) {
    const end = part.index! + ("segment" in part ? part.segment : part[0]).length;
    if (end >= step) return at + end;
  }
  return text.length;
}

// A stream is a sequence of cumulative snapshots. Pace only new text; a new
// row, correction or restored history must never play back the conversation.
export function streamText(
  source: () => string,
  identity: () => string,
  enabled: () => boolean,
  live = enabled,
) {
  let id = untracked(identity),
    target = "",
    at = 0;
  let frame: number | undefined,
    step = 0,
    deadline = 0;
  let streaming = false,
    first = true;
  function stop() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    step = 0;
  }
  cleanup(stop);

  function tick(now: number) {
    const remaining = target.length - at;
    at = now >= deadline ? target.length : advance(target, at, step);
    if (at === target.length) stop();
    else {
      // Keep the current frame's speed; absorb coalesced arrivals on the next.
      step = Math.max(step, Math.ceil(remaining / 8));
      frame = requestAnimationFrame(tick);
    }
    visible.set(target.slice(0, at));
  }

  const visible = linkedSignal(() => {
    const next = source(),
      key = identity(),
      active = live();
    const changed = next !== target;
    const pending = next.length - at;
    const initial = first;
    const finishing = !active && streaming;
    first = false;
    streaming = active;
    const smooth =
      (active || finishing || frame !== undefined) &&
      enabled() &&
      !reduceMotion() &&
      lifecycle() === "active";
    const append =
      smooth &&
      id === key &&
      (!changed || next.startsWith(target)) &&
      !((initial || !active) && pending > 512);
    id = key;
    target = next;
    if (!append || pending <= 0) {
      stop();
      at = next.length;
      return next;
    }
    if (!changed && !finishing) return next.slice(0, at);
    // The stream owns one display clock. No interval per packet, no fixed
    // character cap and no slow one-character tail after a burst or commit.
    if (finishing || frame === undefined) step = Math.ceil(pending / (active ? 8 : 3));
    deadline = performance.now() + (active ? 160 : 60);
    if (initial) at = advance(next, 0, step);
    if (frame === undefined && at < next.length) frame = requestAnimationFrame(tick);
    return next.slice(0, at);
  });
  return visible;
}
