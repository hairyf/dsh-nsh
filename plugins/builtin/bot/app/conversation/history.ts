import { cleanup, signal } from "nsh";
import { messageKey, type Message, type Page } from "../../shared/api";
import type { ChatProps } from "../contracts";
import { chatRows } from "./conversation-rows";

// DS Bot cells.js EarlierParts: compare the position, not JSON field order.
export function cursorKey(cursor: Page["cursor"]) {
  if (cursor && typeof cursor === "object" && !Array.isArray(cursor) && Number.isInteger(cursor.part))
    return `${cursor.part}:${cursor.beforeSeq ?? "start"}`;
  return JSON.stringify(cursor ?? null);
}

function identity(item: Message) {
  return item.messageId != null ? JSON.stringify([item.sessionId, item.kind, item.messageId]) : messageKey(item);
}

// One owner for automatic fill, manual retry and search. A new head invalidates
// both late responses and their finally blocks, without waiting for the old host.
export function createHistory(chat: ChatProps, head: () => Page | undefined) {
  const earlier = signal<Page | undefined>(undefined);
  const cursor = () => earlier() ? earlier()?.cursor : head()?.cursor;
  const loading = signal(false), paused = signal(false);
  const tried = new Set<string>();
  let generation = 0, empty = 0;
  cleanup(() => { generation++; });
  function reset() {
    generation++;
    tried.clear();
    empty = 0;
    earlier.set(undefined);
    paused.set(false);
    loading.set(false);
  }
  async function load(manual = false) {
    const token = cursor(), mine = generation;
    if (token == null || loading() || (!manual && paused())) return;
    if (manual) {
      empty = 0;
      tried.clear();
    }
    loading.set(true);
    paused.set(false);
    tried.add(cursorKey(token));
    try {
      const prev = await chat.api.chat(chat.target, token);
      if (generation !== mine) return;
      const past = earlier()?.items ?? [];
      const seen = new Set([...past, ...(head()?.items ?? [])].map(identity));
      const items = prev.items.filter(item => {
        const key = identity(item);
        if (key === undefined) return true;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      // Match MAX_EARLIER_EMPTY_AUTO_PAGES, counting invisible projections too.
      empty = chatRows({ ...prev, items }, chat.t).rows.length ? 0 : empty + 1;
      const repeated = prev.cursor != null && tried.has(cursorKey(prev.cursor));
      paused.set(repeated || empty >= 8);
      earlier.set({ items: [...items, ...past], cursor: repeated ? token : prev.cursor });
    } catch (e) {
      if (generation !== mine) return;
      paused.set(true);
      chat.report(e);
    } finally {
      if (generation === mine) loading.set(false);
    }
  }
  return { earlier, cursor, loading, paused, reset, load };
}
