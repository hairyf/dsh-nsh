// The native editor owns ordinary cursor movement. Vim commands additionally
// need cluster boundaries on QuickJS builds without Intl.Segmenter.
function boundaries(text: string) {
  const points = [0];
  let index = 0;
  let joined = false;
  let regional = false;
  for (const c of text) {
    const flag = /[\u{1f1e6}-\u{1f1ff}]/u.test(c);
    const combining = /[\p{M}\u200d\u{1f3fb}-\u{1f3ff}]/u.test(c);
    if (index && !joined && !combining && !(flag && regional)) points.push(index);
    joined = c === "\u200d";
    regional = flag && !regional;
    index += c.length;
  }
  if (index) points.push(index);
  return points;
}

const lineStart = (s: string, at: number) => at <= 0 ? 0 : s.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (s: string, at: number) => {
  const next = s.indexOf("\n", at);
  return next < 0 ? s.length : next;
};

export function vimCommand(text: string, at: number, key: string) {
  const start = lineStart(text, at);
  const end = lineEnd(text, at);
  const indent = start + (text.slice(start, end).match(/^\s*/u)?.[0].length ?? 0);
  const move = (pos: number, insert = false) => ({ text, pos, insert });
  const remove = (lo: number, hi: number) => ({ text: text.slice(0, lo) + text.slice(hi), pos: lo, insert: false });
  const open = (pos: number, caret: number) => ({ text: text.slice(0, pos) + "\n" + text.slice(pos), pos: caret, insert: true });
  switch (key) {
    case "0": return move(start);
    case "$": case "A": return move(end, key === "A");
    case "^": case "I": return move(indent, key === "I");
    case "i": return move(at, true);
    case "o": return open(end, end + 1);
    case "O": return open(start, start);
    case "dd": return remove(start, Math.min(text.length, end + 1));
    case "d$": return remove(at, end);
    case "d0": return remove(start, at);
    case "d^": return remove(Math.min(indent, at), Math.max(indent, at));
    case "dw": case "w": {
      let pos = at;
      while (pos < text.length && !/\s/u.test(text[pos])) pos++;
      if (key === "dw") return remove(at, pos);
      while (pos < text.length && /\s/u.test(text[pos])) pos++;
      return move(pos);
    }
    case "b": {
      let pos = at;
      while (pos > 0 && /\s/u.test(text[pos - 1])) pos--;
      while (pos > 0 && !/\s/u.test(text[pos - 1])) pos--;
      return move(pos);
    }
    case "k": case "j": {
      if (key === "k" ? !start : end === text.length) return move(at);
      const next = key === "k" ? lineStart(text, start - 1) : end + 1;
      const columns = boundaries(text.slice(next, lineEnd(text, next)));
      const column = boundaries(text.slice(start, at)).length - 1;
      return move(next + columns[Math.min(column, columns.length - 1)]);
    }
    case "x": case "X": case "h": case "l": case "a": {
      const points = boundaries(text);
      const i = points.findIndex((p) => p >= at);
      const prior = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      if (key === "h") return move(prior);
      if (key === "l" || key === "a") return move(next, key === "a");
      return key === "X" || (at > 0 && at === end) ? remove(prior, at) : remove(at, next);
    }
    default: return move(at);
  }
}
