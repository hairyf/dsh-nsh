// Adapted for NSH from zai-org/ZCode 82a618d, ai-elements/message.tsx (Apache-2.0).
// Plan opacity only. Message layout, copy and selection always use the full snapshot.
const segmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : undefined;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const clusters =
  /\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200D.[\p{Mark}\p{Emoji_Modifier}]*)*/gsu;

function revealUnits(text: string, offset: number) {
  const units: { start: number; end: number }[] = [];
  const words =
    segmenter?.segment(text) ??
    text.matchAll(
      /[\p{L}\p{N}_][\p{L}\p{N}_\p{Mark}]*|\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200D.[\p{Mark}\p{Emoji_Modifier}]*)*/gsu,
    );
  for (const part of words) {
    const word = "segment" in part ? part.segment : part[0];
    if (!word.trim() || word === "\uFFFC") continue;
    const start = offset + part.index!;
    if (cjk.test(word)) {
      for (const match of word.matchAll(clusters)) {
        const at = start + match.index!;
        units.push({ start: at, end: at + match[0].length });
      }
    } else units.push({ start, end: start + word.length });
  }
  return units;
}

export function revealSchedule() {
  let clock = -Infinity,
    arrival = -Infinity;
  let rate = 0,
    gap = 0;
  return (suffix: string, offset: number, now: number) => {
    const units = revealUnits(suffix, offset);
    const count = units.length;
    if (!count) return [];
    // Spread coalesced bursts across a few units, at most 250ms behind the host.
    const perUnit = rate ? 1 / rate : 30 / count;
    const lag = Math.max(80, Math.min(250, Math.max(6 * perUnit, 1.5 * gap)));
    const tail = Math.max(clock, now);
    const available = Math.min(Math.max(0, now + 250 - tail), Math.max(15, now + lag - tail));
    const interval = Math.min(40, available / count);
    const first = Math.max(now, clock + interval);
    clock = first + (count - 1) * interval;
    const delta = Math.max(10, now - arrival);
    if (delta <= 300) {
      rate = rate ? rate * 0.7 + (0.3 * count) / delta : count / delta;
      gap = gap ? gap * 0.7 + 0.3 * delta : delta;
    }
    arrival = now;
    return units.map((unit, index) => ({ ...unit, time: first + index * interval }));
  };
}
