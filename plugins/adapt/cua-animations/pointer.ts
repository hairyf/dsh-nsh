// The animator forwards these snapshots independently of the preview's video frames.
const coordinates = ["fromX", "fromY", "x", "y", "toX", "toY"] as const;
const times = ["startedAt", "travelMs", "dragMs", "holdMs"] as const;
const fields = new Set([...coordinates, ...times, "sequence", "clicks", "reducedMotion"]);

export type PointerCue = Record<(typeof coordinates)[number] | (typeof times)[number], number> & {
  sequence: number;
  clicks: number;
  reducedMotion: boolean;
};

/** Match the strict cua-animations cue schema without throwing on unknown overlays. */
export function parsePointerCue(data: unknown): PointerCue | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const cue = data as PointerCue;
  const keys = Object.keys(cue);
  if (
    keys.length !== fields.size ||
    !keys.every((key) => fields.has(key)) ||
    !Number.isSafeInteger(cue.sequence) ||
    cue.sequence < 1 ||
    !Number.isSafeInteger(cue.clicks) ||
    cue.clicks < 0 ||
    typeof cue.reducedMotion !== "boolean" ||
    !coordinates.every((key) => Number.isFinite(cue[key])) ||
    !times.every((key) => Number.isFinite(cue[key]) && cue[key] >= 0)
  )
    return null;
  return cue;
}

/** Timing offsets from Pointer.module.css, in milliseconds from the start of this action. */
export function pointerTimeline(cue: PointerCue) {
  const drag = cue.x !== cue.toX || cue.y !== cue.toY;
  const contact = cue.travelMs + 75;
  const lift = contact + cue.holdMs;
  const second = lift + 60 + 58.5;
  const slideStart = (cue.reducedMotion ? 0 : contact) + 200;
  const slideEnd = slideStart + (cue.reducedMotion ? 260 : Math.max(60, cue.dragMs));
  const release = drag ? slideEnd : lift;
  let end = drag ? slideEnd : cue.travelMs;
  if (cue.reducedMotion) {
    if (!drag) end = cue.clicks ? 200 : 0;
  } else if (cue.clicks > 1) {
    end = Math.max(end, second + 680, second + cue.holdMs + 170);
  } else if (cue.clicks) {
    end = Math.max(contact + 680, release + 170);
  }
  return { drag, contact, lift, second, slideStart, slideEnd, release, end };
}
