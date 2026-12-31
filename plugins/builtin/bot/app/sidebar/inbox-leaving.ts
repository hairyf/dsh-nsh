// Adapted from DS Bot e818174f1 src/client/inbox.js (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. One lifetime per open inbox.
import type { InboxItem } from "../../shared/api";
import { INBOX_SECTIONS } from "../../notice/shared/inbox-text.js";

const SETTLE_MS = 580;
const REDUCED_SETTLE_MS = 320;
const EXIT_MS = 300; // motion.js: sampled SPRING_TRAIL
const EXIT_BUFFER_MS = 48;
export const inboxTrail = { stiffness: 289, damping: 29.2 };

export type InboxEntry = InboxItem & { phase?: "settled" | "exiting" };
type Leaving = { row: InboxEntry; timer?: number };

export function inboxLeaving(reducedMotion: () => boolean, publish: (rows: InboxEntry[]) => void) {
  let disposed = false;
  let live = new Map<string, InboxItem>();
  const gone = new Map<string, Leaving>();
  const rows = (): InboxEntry[] => [
    ...live.values(),
    ...Array.from(gone.values(), (entry) => entry.row),
  ];

  function update(items: InboxItem[]) {
    if (disposed) return [];
    const next = new Map<string, InboxItem>();
    for (const item of items) {
      if (next.has(item.id)) continue;
      // The render callback builds the live card. Preserve its input and focus on
      // identical polls, but never reuse a card from the previous leaving generation.
      const prev = live.get(item.id);
      const keys = Object.keys(item) as (keyof InboxItem)[];
      next.set(
        item.id,
        prev && keys.length === Object.keys(prev).length && keys.every((k) => item[k] === prev[k])
          ? prev
          : item,
      );
      const restored = gone.get(item.id);
      if (restored) {
        clearTimeout(restored.timer);
        gone.delete(item.id);
      }
    }
    for (const { id, kind, group, botId, roomId, at } of live.values()) {
      if (next.has(id)) continue;
      // Only keep attribution and sort keys. Never retain form values or a callable card.
      const entry: Leaving = { row: { id, kind, group, botId, roomId, at, phase: "settled" } };
      gone.set(id, entry);
    }
    live = next;
    return rows();
  }

  // Only the two asynchronous phase changes publish. A poll returns the new
  // projection synchronously; tracking it just arms timers for new departures.
  function schedule() {
    for (const [id, entry] of gone) {
      if (entry.timer !== undefined) continue;
      const quiet = reducedMotion();
      const remove = () => {
        // Identity is the generation token: a queued callback cannot remove a newer exit.
        if (gone.get(id) !== entry) return;
        gone.delete(id);
        publish(rows());
      };
      entry.timer = setTimeout(
        () => {
          if (gone.get(id) !== entry) return;
          if (quiet || reducedMotion()) return remove();
          entry.row = { ...entry.row, phase: "exiting" };
          entry.timer = setTimeout(remove, EXIT_MS + EXIT_BUFFER_MS);
          publish(rows());
        },
        quiet ? REDUCED_SETTLE_MS : SETTLE_MS,
      );
    }
  }

  function dispose() {
    disposed = true;
    for (const entry of gone.values()) clearTimeout(entry.timer);
    gone.clear();
    live.clear();
  }
  return { update, schedule, dispose };
}

export function inboxSections(visible: InboxEntry[], who: string, previous: string[]) {
  // A settling source keeps its place even though leaving rows follow live rows.
  const ids = new Set(visible.map((item) => item.roomId ?? item.botId));
  const sources = previous.filter((id) => ids.delete(id));
  for (const id of ids) if (id !== undefined) sources.push(id);
  const activeWho = who !== "all" && !sources.includes(who) ? "all" : who;
  const shown = visible.filter(
    (item) => activeWho === "all" || item.botId === activeWho || item.roomId === activeWho,
  );
  const sections = INBOX_SECTIONS.map(([group, title]) => {
    const rows = shown
      .filter((item) => item.group === group)
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || (a.id < b.id ? -1 : 1));
    const left = rows.filter((item) => !item.phase).length;
    const exiting = rows.every((item) => item.phase === "exiting");
    return { group, title, rows, left, exiting };
  }).filter((section) => section.rows.length > 0);
  return { sections, sources, activeWho };
}
