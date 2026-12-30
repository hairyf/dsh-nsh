// OpenBitFun transcriptSearch.ts: index rows, then address individual occurrences
// by ordinal so streaming updates don't allocate a result object per character.
import { computed, effect, keymap, linkedSignal, signal, Text, type InputRef, View } from "nsh";
import { Input, TextView, type TextViewBlock, type TextViewDocument, type TextViewInline } from "nsh/base";
import { alpha, colors, fieldText, Icon } from "../../../components/gallery-ui";
import { splitQuote } from "../../../shared/prompt-text";
import { splitComments } from "./message-context";
import { Tool } from "../sessions/controls";
import type { ChatRow } from "./chat-rows";

export type FindRequest = { query?: string; snippet?: string };
export type FindMark = { needle: string; active: number };

function matcher(needle: string) {
  return new RegExp(needle.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), "giu");
}

function tint(active: boolean) {
  return active ? alpha(colors.warn, .42) : alpha(colors.accent, .22);
}

function parts(text: string, regex: RegExp, first: number) {
  const result: { text: string; index?: number }[] = [];
  let end = 0;
  for (const match of text.matchAll(regex)) {
    if (end < match.index) result.push({ text: text.slice(end, match.index) });
    result.push({ text: match[0], index: first++ });
    end = match.index + match[0].length;
  }
  if (end < text.length) result.push({ text: text.slice(end) });
  return result;
}

export function FoundText(p: { text: string; mark?: FindMark; before?: string }) {
  const runs = computed(() => {
    if (!p.mark) return [{ text: p.text, index: undefined }];
    const regex = matcher(p.mark.needle);
    return parts(p.text, regex, p.before?.match(regex)?.length ?? 0);
  });
  return <Each of={runs()} key="index">{run => (
    <Text style={run().index === undefined ? {} : { backgroundColor: tint(run().index === p.mark?.active) }}>{run().text}</Text>
  )}</Each>;
}

// Visit the same visible Markdown leaves for counting and for rendering.
// Link targets and Markdown delimiters must not become invisible matches.
function visit(document: TextViewDocument, regex: RegExp, active?: number) {
  let count = 0;
  function inlines(list: TextViewInline[]) {
    const marked: TextViewInline[] = [];
    for (const node of list) {
      if (node.type === "text" || node.type === "code") {
        const value = node.type === "text" ? node.text : node.code;
        if (active === undefined) {
          for (const _ of value.matchAll(regex)) count++;
          continue;
        }
        for (const run of parts(value, regex, count)) {
          const child: TextViewInline = node.type === "text" ? { type: "text", text: run.text } : { type: "code", code: run.text };
          if (run.index === undefined) marked.push(child);
          else marked.push({
            type: "highlight",
            color: tint(count++ === active),
            content: [{ type: "textStyle", color: colors.text, content: [child] }],
          });
        }
      } else {
        if ("content" in node && node.content) inlines(node.content);
        if (active !== undefined) marked.push(node);
      }
    }
    if (active !== undefined) {
      list.length = 0;
      for (const node of marked) list.push(node);
    }
  }
  function blocks(list: TextViewBlock[]) {
    for (const block of list) {
      if (block.type === "codeBlock") {
        const content: TextViewInline[] = [{ type: "text", text: block.code }];
        const before = count;
        inlines(content);
        if (active !== undefined && count !== before) block.content = content;
      } else if (block.type === "list") {
        for (const item of block.items) blocks(item.children);
      } else if (block.type === "table") {
        for (const row of [block.head, ...block.rows ?? []]) for (const cell of row) inlines(cell.content);
      } else {
        if (block.type === "details") inlines(block.summary);
        if ("content" in block && block.content) inlines(block.content);
        if ("children" in block && block.children) blocks(block.children);
      }
    }
  }
  blocks(document.blocks);
  for (const note of document.footnotes ?? []) blocks(note.children);
  return count;
}

export function markDocument(document: TextViewDocument, mark: FindMark) {
  visit(document, matcher(mark.needle), mark.active);
}

export function createTranscriptFind(
  request: () => FindRequest | null | undefined,
  rows: () => ChatRow[],
  reveal: (index: number, position: number) => void,
) {
  const initialQuery = computed(() => request() ? request()?.query ?? "" : null);
  const query = linkedSignal(() => initialQuery() ?? "");
  const selected = linkedSignal((): number | null => { initialQuery(); return null; });
  const needle = computed(() => query().trim());
  const index = computed(() => {
    const regex = matcher(needle());
    const cache = new WeakMap<ChatRow, number>();
    return (row: ChatRow) => {
      if (row.kind !== "user" && row.kind !== "assistant") return 0;
      const previous = cache.get(row);
      if (previous !== undefined) return previous;
      let count = 0;
      const value = row.item.text;
      if (row.kind === "user") {
        const { quote, body } = splitQuote(splitComments(value).rest);
        count = (quote?.match(regex)?.length ?? 0) + (body.match(regex)?.length ?? 0);
      } else if (regex.test(value)) {
        regex.lastIndex = 0;
        count = visit(TextView.parse(value, { html: false }), regex);
      }
      cache.set(row, count);
      return count;
    };
  });
  const results = computed(() => {
    let total = 0, initial = 0;
    const matches = new Map<string, { first: number; count: number; index: number }>();
    // session/searchStream supplies a whitespace-normalized, possibly elided
    // snippet and sessionId. It doesn't supply a turn number or a sequence.
    const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
    const snippet = normalize(request()?.snippet?.replace(/^…|…$/g, "") ?? "");
    if (request() && needle()) {
      const countOf = index();
      rows().forEach((row, index) => {
        const count = countOf(row);
        if (!count) return;
        if (snippet && (row.kind === "user" || row.kind === "assistant")) {
          const text = normalize(row.item.text);
          const offset = text.indexOf(snippet);
          if (offset >= 0) {
            const before = text.slice(0, offset).match(matcher(needle()))?.length ?? 0;
            initial = total + Math.min(count - 1, before);
          }
        }
        matches.set(row.key, { first: total, count, index });
        total += count;
      });
    }
    return { matches, total, initial };
  });
  const total = () => results().total;
  const current = computed(() => (selected() ?? results().initial) % (total() || 1));
  const setQuery = (value: string) => { selected.set(0); query.set(value); };
  const jump = (delta: number) => {
    if (total()) selected.set((current() + total() + delta) % total());
  };
  const mark = (key: string): FindMark | undefined => {
    const row = results().matches.get(key);
    if (!row) return;
    const active = current() - row.first;
    return { needle: needle(), active: active >= 0 && active < row.count ? active : -1 };
  };
  let input: InputRef | undefined;
  effect(() => {
    const target = request();
    if (!target) return;
    const frame = requestAnimationFrame(() => input?.focus());
    return () => cancelAnimationFrame(frame);
  });
  const destination = computed(() => {
    for (const row of results().matches.values()) {
      const ordinal = current() - row.first;
      if (ordinal < 0 || ordinal >= row.count) continue;
      const target = rows()[row.index];
      if (target.kind !== "assistant" && target.kind !== "user") continue;
      const text = target.item.text;
      let occurrence = 0;
      let offset = 0;
      for (const match of text.matchAll(matcher(needle()))) {
        offset = match.index;
        if (occurrence++ === ordinal) break;
      }
      // Approximate wrapped lines within the virtualized row, including blank lines.
      const lines = (value: string) => value.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 64)), 0);
      return { index: row.index, position: (lines(text.slice(0, offset)) - .5) / lines(text) };
    }
  });
  const targetIndex = computed(() => destination()?.index);
  const targetPosition = computed(() => destination()?.position);
  effect(() => {
    const index = targetIndex(), position = targetPosition();
    if (index === undefined || position === undefined) return;
    const frame = requestAnimationFrame(() => reveal(index, position));
    return () => cancelAnimationFrame(frame);
  });
  return { query, setQuery, jump, current, total, mark, bind: (ref: InputRef) => { input = ref; } };
}

export function FindBar(p: { find: ReturnType<typeof createTranscriptFind>; zh: boolean; width: number; close: () => void }) {
  const f = p.find;
  const focused = signal(false);
  effect(() => {
    if (!focused()) return;
    return keymap.bind({ "shift+enter": () => f.jump(-1), enter: () => f.jump(1), escape: p.close },
      { when: "always", overFocused: true });
  });
  const count = () => {
    if (!f.total()) return p.zh ? "没有结果" : "No results";
    return p.zh ? (f.current() + 1) + " 个结果，共 " + f.total() + " 个结果" : (f.current() + 1) + " of " + f.total();
  };
  const hint = () => p.zh ? "搜索聊天…" : "Search chat…";
  return <View testID="chat-find" class="absolute top-2 overflow-hidden rounded-2xl border border-border bg-background shadow-lg"
    style={{ width: 340, maxWidth: "94%", right: Math.max(8, Math.min(150, p.width - 356)) }}>
    <View class="flex-row items-center gap-2 pl-4 pr-2" style={{ height: 44 }}>
      <Icon name="search" size={14} tint={colors.text} />
      <Input testID="chat-find-input" ref={f.bind} autoFocus value={f.query()} placeholder={hint()} accessibilityLabel={hint()}
        onChange={e => f.setQuery(e.value)} onFocus={() => focused.set(true)} onBlur={() => focused.set(false)}
        style={{ ...fieldText({ inWell: true }), flex: 1, minWidth: 0 }} />
      <View class="h-4 border-l border-border" />
      <Tool compact testID="chat-find-close" name="close" label={p.zh ? "关闭查找" : "Close find"} onPress={p.close} />
    </View>
    <If when={!!f.query().trim()}>
      <View class="flex-row items-center gap-1 border-t border-border px-3" style={{ height: 36 }}>
        <Tool compact testID="chat-find-prev" name="arrow-up" disabled={!f.total()} label={p.zh ? "上一个" : "Previous"} onPress={() => f.jump(-1)} />
        <Tool compact testID="chat-find-next" name="arrow-down" disabled={!f.total()} label={p.zh ? "下一个" : "Next"} onPress={() => f.jump(1)} />
        <View class="flex-1" />
        <Text testID="chat-find-count" style={{ fontSize: 13, color: colors.muted }}>{count()}</Text>
      </View>
    </If>
  </View>;
}
