export interface HistoryEntry { text: string; ts: number; project: string }

export function projectKey(path: string | null | undefined) {
  const key = (path ?? "").replace(/\\/gu, "/").replace(/(.)\/+$/u, "$1");
  return /^(?:[A-Za-z]:\/|\/\/)/u.test(key) ? key.toLowerCase() : key;
}

export function historyEntries(raw: string | null): HistoryEntry[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((e) => e && typeof e.text === "string" && e.text.trim() && typeof e.project === "string" && Number.isFinite(e.ts));
  } catch {
    return [];
  }
}

// Newest first. A submission in project B does not break consecutive
// duplicate suppression in A. Both the arrow walk and Ctrl+R use this order.
export function mergeHistory(entries: readonly HistoryEntry[]) {
  const last = new Map<string, string>();
  const count = new Map<string, number>();
  const next: HistoryEntry[] = [];
  for (const entry of entries) {
    const n = count.get(entry.project) ?? 0;
    if (n >= 200 || last.get(entry.project) === entry.text || !entry.text.trim()) continue;
    last.set(entry.project, entry.text);
    count.set(entry.project, n + 1);
    next.push(entry);
    if (next.length === 2000) break;
  }
  return next;
}

export function searchHistory(entries: readonly HistoryEntry[], project: string, query: string) {
  const find = query.trim().toLowerCase();
  return entries.filter((e) => e.project === project && (!find || e.text.toLowerCase().includes(find)));
}

// The inbox is FIFO; the arrow walk is newest-first. Never use a matching
// engine note or a job notification as an editable copy of a user message.
export function lastQueuedPrompt<T extends { text: string; sourceKind: string }>(queue: readonly T[], text?: string): T | undefined {
  for (let i = queue.length - 1; i >= 0; i--) {
    const item = queue[i];
    if (item.sourceKind === "user" && (text === undefined || item.text === text)) return item;
  }
  return undefined;
}

// Up at the oldest row still recalls it: a new copy could have entered the
// inbox since the previous keypress. Down never withdraws a copy (#986).
export function historyStep<T extends { text: string; sourceKind: string }>(
  rows: readonly HistoryEntry[], queue: readonly T[], current: number, arrow: -1 | 1,
) {
  if (current < 0 && (arrow > 0 || !rows.length)) return null;
  const index = Math.min(rows.length - 1, current - arrow);
  const entry = rows[index];
  const withdraw = arrow < 0 && entry ? lastQueuedPrompt(queue, entry.text) : undefined;
  return { index, entry, withdraw };
}

export function readableAge(ts: number, zh: boolean) {
  const mins = Math.floor((Date.now() - ts) / 60_000);
  if (mins < 1) return zh ? "刚刚" : "now";
  if (mins < 60) return `${mins}${zh ? " 分钟前" : "m ago"}`;
  if (mins < 1440) return `${Math.floor(mins / 60)}${zh ? " 小时前" : "h ago"}`;
  return `${Math.floor(mins / 1440)}${zh ? " 天前" : "d ago"}`;
}
