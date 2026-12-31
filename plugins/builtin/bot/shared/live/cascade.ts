import type { Page } from "../api";

// The existing recorder emits peak samples every 50 ms. Never submit ambient silence.
export function endOfSpeech() {
  let active = 0;
  let last = 0;
  let floor = 0.005;
  return (peak: number, now: number) => {
    if (peak > Math.max(0.025, floor * 3)) {
      if (now - last > 350) active = 0;
      last = now;
      active++;
    } else {
      floor += (peak - floor) * 0.05;
    }
    return active >= 3 && now - last > 850;
  };
}

export function lastReply(page: Page | undefined, session: string) {
  if (!page || page.sessionId !== session || page.running) return;
  const item = page.items.findLast(
    (row) =>
      (row.kind === "user" || row.kind === "bot") && (!row.sessionId || row.sessionId === session),
  );
  if (!item || item.kind !== "bot" || item.live) return;
  const text = (item.texts?.join("\n") || item.text || "").replace(/```[\s\S]*?```/g, "").trim();
  if (!text) return;
  return {
    key: String(item.messageId ?? item.id ?? item.seq ?? item.turn ?? item.time ?? text),
    text,
  };
}
