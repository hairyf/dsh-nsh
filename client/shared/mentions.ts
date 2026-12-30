import type { DshStore } from "./app-store";
import type { FileEntry } from "./domain-types";

export function sessionMatches(store: DshStore, query: string) {
  if (query.includes("/") || store.transcript().backend !== "dsh") return [];
  const term = query.toLowerCase();
  const active = store.activeSessionId();
  return store.sessions().filter(row => row.id !== active && !row.archived && row.backend === "dsh" &&
    [row.title, row.id, row.cwd].some(value => value?.toLowerCase().includes(term)))
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
}

export function listedMentions(rows: Pick<FileEntry, "name" | "isDir">[], path: string, prefix: string) {
  return rows.filter(row => row.name.toLowerCase().includes(prefix.toLowerCase()))
    .map(row => ({ name: row.name, isDir: row.isDir, path: path ? path + "/" + row.name : row.name }))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
}

export interface Mention { start: number; end: number; query: string; suffix: string }

export function mentionAtCaret(text: string, at: number, dismissedStart: number | null = null): Mention | null {
  const prefix = text.slice(0, at);
  const trigger = /(?:^|\s)@(?:"([^"\n]*)|([^\s"@]*))$/u.exec(prefix);
  if (!trigger || trigger[2]?.startsWith("[")) return null;
  const quoted = trigger[1] !== undefined;
  const body = trigger[1] ?? trigger[2] ?? "";
  const start = at - body.length - (quoted ? 2 : 1);
  if (start === dismissedStart) return null;
  let end = at;
  if (quoted) {
    const close = text.indexOf('"', at);
    if (close >= 0) end = close + 1;
  } else {
    while (end < text.length && !/\s/u.test(text[end])) end++;
  }
  const raw = quoted ? text.slice(end).match(/^#L\d+(?:-\d+)?(?=\s|$)/u)?.[0] ?? "" : text.slice(start + 1, end);
  const range = /#L(\d+)(?:-(\d+))?$/u.exec(raw);
  const suffix = range && (quoted || range.index > 0) && Number(range[1]) > 0 && Number(range[2] ?? range[1]) >= Number(range[1]) ? range[0] : "";
  return { start, end: end + (quoted ? suffix.length : 0), suffix, query: quoted ? body : body.slice(0, raw.length - suffix.length) };
}
