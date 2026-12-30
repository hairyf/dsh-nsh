import type { SessionSearchHit } from "../../../shared/domain-types";
import type { ChatRow } from "./chat-rows";

// Use the same width and case folding for search results and transcript rows.
// Keep UTF-16 offsets intact for the excerpt highlights.
export function fold(text: string) {
  // Most messages are ASCII or CJK. Avoid allocating a string per character
  // when scanning long conversations with no width or case expansions.
  if (!/[^\p{ASCII}\u3001-\u9fff]/u.test(text)) return text.toLowerCase();
  let out = "";
  for (const ch of text) {
    const n = ch.charCodeAt(0);
    const value =
      n === 0x3000 ? " " : n >= 0xff01 && n <= 0xff5e ? String.fromCharCode(n - 0xfee0) : ch;
    const lower = value.toLowerCase();
    out += lower.length === ch.length ? lower : ch;
  }
  return out;
}

const normalize = (text: string) => fold(text).trim().replace(/\s+/g, " ");

export type MessageMatches = { keys: string[]; index: number };

export function findMessages(
  rows: ChatRow[],
  query: string,
  hit: SessionSearchHit,
): MessageMatches | undefined {
  const phrase = normalize(query);
  if (!phrase) return;
  const excerpt = normalize(hit.snippet ?? "")
    .replace(/^(?:…|\.\.\.)|(?:…|\.\.\.)$/g, "")
    .trim();
  const terms = phrase.split(" ");
  const matches: { key: string; score: number; full: boolean; anchored: boolean }[] = [];
  const remaining = terms.slice();
  function collect(rows: ChatRow[]) {
    for (const row of rows) {
      if (row.kind === "process") {
        // collapsedRows is a subset of rows and may omit intermediate replies.
        collect(row.rows);
        continue;
      }
      if (row.kind !== "user" && row.kind !== "assistant" && row.kind !== "pending") continue;
      const item = row.kind === "pending" ? row.prompt : row.item;
      if (!item.text) continue;
      const text = normalize(item.text);
      const role = row.kind === "pending" ? "user" : row.kind;
      const sameRole = hit.role === role;
      const sameId =
        !!hit.messageId &&
        (hit.messageId === item.id ||
          (row.kind !== "pending" && hit.messageId === row.item.feedbackMessageId));
      const sameSeq = row.kind !== "pending" && hit.seq === row.item.seq && (!hit.role || sameRole);
      const quoted = !!excerpt && text.includes(excerpt);
      if (!quoted && !terms.some((term) => text.includes(term))) continue;
      const offsets = new Map<string, number>();
      let found = 0;
      for (const term of terms) {
        const at = text.indexOf(term, offsets.get(term));
        if (at < 0) continue;
        offsets.set(term, at + term.length);
        found++;
        const index = remaining.indexOf(term);
        if (index >= 0) remaining.splice(index, 1);
      }
      // Older hosts only return the excerpt. Prefer it over a newer message
      // containing the same words, and break equal scores in favor of recency.
      const score =
        (sameId ? 32 : sameSeq ? 16 : quoted ? 8 : 0) +
        (sameRole ? 4 : 0) +
        (text.includes(phrase) ? 2 : 0) +
        Number(text === excerpt);
      matches.push({
        key: row.key,
        full: found === terms.length,
        anchored: sameId || sameSeq || quoted,
        score,
      });
    }
  }
  collect(rows);
  // A multi-word query can match across messages. Only include partial
  // matches if necessary, or when the host explicitly selected one.
  const split = !remaining.length && !matches.some((m) => m.full);
  const visible = matches.filter((m) => split || m.full || m.anchored);
  if (!visible.length) return;
  let index = 0;
  for (let i = 1; i < visible.length; i++) if (visible[i].score >= visible[index].score) index = i;
  return { keys: visible.map((m) => m.key), index };
}

// Project the one affected turn as open, so its reply has a real List index
// even when foldedReplies hides it. Leave the cached rows and preferences intact.
export function revealMessage(rows: ChatRow[], key?: string): ChatRow[] {
  if (!key) return rows;
  const index = rows.findIndex(
    (r) => r.kind === "process" && r.scope === "turn" && r.rows.some((child) => child.key === key),
  );
  const turn = rows[index];
  if (turn?.kind !== "process") return rows;
  const header = { ...turn, rows: [], collapsedRows: [], collapsible: false, defaultOpen: true };
  return [...rows.slice(0, index), header, ...turn.rows, ...rows.slice(index + 1)];
}
