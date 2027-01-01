import type { DiffSide } from "nsh/base";
import type { ReviewFile } from "./types";

type Line = { old?: number; new?: number; text: string; noEol?: boolean };
export type Hunk = { start: number; end: number; label: string; lines: Line[]; old: number; next: number; oldCount: number; newCount: number };

// DiffView indexes annotations by visible side text, but decorations and the
// review store by file line. Keep those coordinates distinct across gaps.
const cache = new WeakMap<ReviewFile, Hunk[]>();
export function hunks(file: ReviewFile) {
  const cached = cache.get(file);
  if (cached) return cached;
  const result: Hunk[] = [];
  let group: Hunk | undefined;
  let old = 1, next = 1;
  for (const raw of file.binary ? [] : file.patch.split(/\r?\n/)) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)/.exec(raw);
    if (header) {
      // Zero-length ranges specify the line before the insertion point.
      const start = next;
      old = Number(header[1]) + Number(header[2] === "0");
      next = Number(header[3]) + Number(header[4] === "0");
      group = {
        start,
        end: next - 1,
        label: header[5],
        lines: [],
        old,
        next,
        oldCount: 0,
        newCount: 0,
      };
      result.push(group);
      continue;
    }
    // A type change can have another file header within the same Git patch.
    if (raw.startsWith("diff --git ")) group = undefined;
    if (!group) continue;
    if (raw.startsWith("\\") && group.lines.length) group.lines[group.lines.length - 1].noEol = true;
    if (!/^[ +-]/.test(raw)) continue;
    const line: Line = { text: raw.slice(1) };
    if (raw[0] !== "+") { line.old = old++; group.oldCount++; }
    if (raw[0] !== "-") { line.new = next++; group.newCount++; }
    group.lines.push(line);
  }
  const nonempty = result.filter(h => h.lines.length);
  cache.set(file, nonempty);
  return nonempty;
}

export type Hit = { side: DiffSide; line: number; from: number; to: number; context: boolean; old?: number };
export function search(file: ReviewFile, query: RegExp, collect: boolean) {
  const hits: Hit[] = [];
  let count = 0;
  const pattern = new RegExp(query.source, query.global ? query.flags : query.flags + "g");
  for (const hunk of hunks(file)) for (const line of hunk.lines) {
    for (const m of line.text.matchAll(pattern)) {
      if (!m[0].length) continue;
      if (collect) hits.push({ side: line.new == null ? "old" : "new", line: (line.new ?? line.old!) - 1,
        from: m.index!, to: m.index! + m[0].length, context: line.old != null && line.new != null, old: line.old });
      count++;
    }
  }
  return { hits, count };
}

// Recount actual hunk bodies: transcript headers and truncated patches can
// have incomplete counts, which native patch parsing deliberately rejects.
export function model(file: ReviewFile, expanded: Map<Hunk, string[]>) {
  const path = file.path.replace(/[\r\n\t]/g, " ").trimEnd();
  const patch = [`--- ${path}`, `+++ ${path}`];
  const old: Line[] = [], next: Line[] = [];
  const range = (n: number, count: number) => `${count ? n : n - 1},${count}`;
  for (const group of hunks(file)) {
    const context = expanded.get(group) ?? [];
    const n = context.length;
    patch.push(`@@ -${range(group.old - n, group.oldCount + n)} +${range(group.next - n, group.newCount + n)} @@${group.label}`);
    context.forEach((text, i) => {
      const line = { old: group.old - n + i, new: group.next - n + i, text };
      old.push(line); next.push(line); patch.push(" " + text);
    });
    for (const line of group.lines) {
      if (line.old != null) old.push(line);
      if (line.new != null) next.push(line);
      patch.push((line.old == null ? "+" : line.new == null ? "-" : " ") + line.text);
      if (line.noEol) patch.push("\\ No newline at end of file");
    }
  }
  return { path, patch: patch.join("\n") + "\n", old, new: next };
}
