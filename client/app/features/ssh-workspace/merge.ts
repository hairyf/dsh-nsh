export type Side = "draft" | "server";
type Edit = { start: number; end: number; lines: string[]; side: Side; coarse?: boolean };
type Conflict = { line: number; draft: string[]; server: string[] };
type Step = { start: number; end: number; from: number; to: number; previous?: Step };

// Myers' shortest edit paths. Bound work for wholesale rewrites. If the
// budget runs out, keep the entire changed range together for review.
function edits(base: string[], next: string[], side: Side): Edit[] {
  let left = 0,
    n = base.length,
    m = next.length;
  while (left < n && base[left] === next[left]) left++;
  while (n > left && m > left && base[n - 1] === next[m - 1]) {
    n--;
    m--;
  }
  if (left === n && left === m) return [];
  const replacement = () => [
    { start: left, end: n, side, lines: next.slice(left, m), coarse: true },
  ];
  if (left === n || left === m) return replacement();
  const paths = new Map<number, { x: number; tail?: Step }>([[0, { x: left }]]);
  let budget = 250_000;
  for (let distance = 1; distance <= n + m - 2 * left && budget > 0; distance++) {
    for (let k = -distance; k <= distance; k += 2) {
      const add = paths.get(k + 1),
        remove = paths.get(k - 1);
      const inserting = !remove || (add && remove.x < add.x);
      const { x: start, tail } = inserting ? add! : remove!;
      let x = start + (inserting ? 0 : 1);
      let y = x - k;
      // Adjacent insertions and deletions form one replacement.
      const step: Step =
        tail && tail.end === start
          ? { ...tail, end: x, to: y }
          : { start, end: x, from: y - (inserting ? 1 : 0), to: y, previous: tail };
      budget--;
      while (x < n && y < m && base[x] === next[y]) {
        if (--budget <= 0) return replacement();
        x++;
        y++;
      }
      if (x === n && y === m) {
        const result: Edit[] = [];
        for (let edit: Step | undefined = step; edit; edit = edit.previous) {
          result.push({
            start: edit.start,
            end: edit.end,
            lines: next.slice(edit.from, edit.to),
            side,
          });
        }
        return result.reverse();
      }
      paths.set(k, { x, tail: step });
    }
  }
  return replacement();
}

// A final newline terminates the last line. Treating it as an extra empty
// line can turn two appends at the same position into an insert and a replace.
function lines(text: string) {
  if (!text) return [];
  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
}

/** All ranges use the common ancestor's line numbers. */
export function mergeText(original: string, draft: string, server: string) {
  const base = lines(original);
  const changes = [
    ...edits(base, lines(draft), "draft"),
    ...edits(base, lines(server), "server"),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  const parts: (string[] | number)[] = [];
  const conflicts: Conflict[] = [];
  // A replacement that grows the last block may already include an append.
  const appends = (edit: Edit) =>
    edit.end === base.length && edit.lines.length > edit.end - edit.start;
  let cursor = 0;
  for (let i = 0; i < changes.length;) {
    const first = i;
    const { start } = changes[i];
    let end = changes[i++].end;
    while (
      i < changes.length &&
      // Clearing a whole file conflicts even with inserts at its boundaries.
      (!draft ||
        !server ||
        changes[i].start < end ||
        (appends(changes[i - 1]) && appends(changes[i])) ||
        (start === end && changes[i].start === start && changes[i].end === end))
    ) {
      end = Math.max(end, changes[i++].end);
    }
    parts.push(base.slice(cursor, start));
    cursor = end;
    if (i === first + 1) {
      parts.push(changes[first].lines);
      continue;
    }
    const group = changes.slice(first, i);
    const apply = (side: Side) => {
      let at = start;
      const result: string[][] = [];
      for (const edit of group) {
        if (edit.side !== side) continue;
        result.push(base.slice(at, edit.start), edit.lines);
        at = edit.end;
      }
      result.push(base.slice(at, end));
      return result.flat();
    };
    const local = apply("draft"),
      remote = apply("server");
    if (local.length === remote.length && local.every((line, j) => line === remote[j])) {
      parts.push(local);
    } else if (group.every((edit) => !edit.coarse && edit.lines.length === edit.end - edit.start)) {
      // Partially overlapping line-for-line edits still have independent
      // lines on either side. Only ask about the lines changed both ways.
      let j = 0;
      const overlaps = (k: number) =>
        local[k] !== remote[k] && local[k] !== base[start + k] && remote[k] !== base[start + k];
      while (j < local.length) {
        const from = j++;
        const overlap = overlaps(from);
        while (j < local.length && overlaps(j) === overlap) j++;
        if (overlap) {
          parts.push(conflicts.length);
          conflicts.push({
            line: start + from + 1,
            draft: local.slice(from, j),
            server: remote.slice(from, j),
          });
        } else {
          parts.push(
            local
              .slice(from, j)
              .map((line, k) => (line === base[start + from + k] ? remote[from + k] : line)),
          );
        }
      }
    } else {
      parts.push(conflicts.length);
      conflicts.push({ line: start + 1, draft: local, server: remote });
    }
  }
  if (cursor < base.length) parts.push(base.slice(cursor));
  const last = parts.at(-1);
  const newline = { draft: draft.endsWith("\n"), server: server.endsWith("\n") };
  const autoEnd = newline.draft === original.endsWith("\n") ? newline.server : newline.draft;
  return {
    conflicts,
    resolve(choices: Side[]) {
      if (conflicts.some((_, i) => !choices[i])) return null;
      const merged = parts.flatMap((part) =>
        typeof part === "number" ? conflicts[part][choices[part]] : part,
      );
      // A choice at EOF includes that side's line ending. Otherwise keep
      // whichever side changed the final newline relative to the base.
      const end = typeof last === "number" ? newline[choices[last]] : autoEnd;
      return merged.join("\n") + (merged.length && end ? "\n" : "");
    },
  };
}
