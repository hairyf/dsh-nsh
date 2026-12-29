import { cleanup, computed, effect, keymap, linkedSignal, signal, Text, View } from "nsh";
import {
  Button as BaseButton,
  DiffView,
  Input,
  Toolbar,
  type DiffAnnotation,
  type DiffDecoration,
  type DiffLineRange,
  type DiffViewRef,
} from "nsh/base";
import {
  alpha,
  Button,
  colors,
  Icon,
  inputLook,
  isDark,
  Tip,
} from "../../../components/gallery-ui";
import { hunks, model, search, type Hunk } from "./diff-model";
import { modalEscape } from "../../../components/native/modal-escape";
import { minus, plus, row } from "./parts";
import type { ReviewFile, ReviewComment, Translate } from "./types";

type Props = {
  enabled?: boolean; file: ReviewFile; split: boolean; t: Translate;
  loadContext?: (start: number, end: number) => Promise<string[]>;
  onQuote: (text: string) => void; query: RegExp | null; match: number;
  comments: ReviewComment[]; onComment: (item: ReviewComment) => void; onRemove: (item: ReviewComment) => void;
  reveal: (y: number) => void;
};

// As remote patches arrive, avoid scanning previously loaded files again.
const counts = new WeakMap<ReviewFile, { query: RegExp; count: number }>();
export function matchCount(file: ReviewFile, query: RegExp): number {
  if (file.pending || file.problem) return 0;
  const cached = counts.get(file);
  if (cached?.query === query) return cached.count;
  const count = file.parts
    ? file.parts.reduce((n, part) => n + matchCount(part, query), 0)
    : search(file, query, false).count;
  counts.set(file, { query, count });
  return count;
}

// Keep context through virtual list unmounts but not across Git snapshots.
const contexts = new WeakMap<ReviewFile, Map<Hunk, string[]>>();
const active = signal<ReviewFile | null>(null);
const note = () => ({ fontSize: 12, color: colors.muted });

// The app's general up/down tones are monochrome. Give Git changes the same
// meaning as the +/- counts, with a stronger tint only on the edited words.
function changeStyles() {
  const dark = isDark();
  const add = dark ? "#42bd82" : plus(),
    del = minus();
  const tint = (color: string, word = false) =>
    `color-mix(in srgb, ${color} ${word ? (dark ? 30 : 19) : dark ? 13 : 8}%, ${colors.background})`;
  return {
    lineAdded: { backgroundColor: tint(add) },
    lineDeleted: { backgroundColor: tint(del) },
    wordAdded: { backgroundColor: tint(add, true) },
    wordDeleted: { backgroundColor: tint(del, true) },
    lineNumberAdded: { color: plus() },
    lineNumberDeleted: { color: del },
    indicatorAdded: { color: plus() },
    indicatorDeleted: { color: del },
  };
}

export function Diff(p: Props) {
  const t = p.t;
  let view: DiffViewRef | undefined,
    disposed = false;
  const expanded = linkedSignal(() => contexts.get(p.file) ?? new Map<Hunk, string[]>());
  const loading = linkedSignal<Hunk | null>(() => {
    void p.file;
    return null;
  });
  const error = linkedSignal(() => {
    void p.file;
    return "";
  });
  const source = computed(() => model(p.file, expanded()));
  const selection = linkedSignal<DiffLineRange | null>(() => {
    source();
    return null;
  });
  const editing = linkedSignal(() => {
    selection();
    return false;
  });
  const draft = linkedSignal(() => {
    selection();
    return "";
  });
  cleanup(() => {
    disposed = true;
    if (active() === p.file) active.set(null);
  });

  const hits = computed(() => (p.query ? search(p.file, p.query, true).hits : []));
  const decorations = computed(() => {
    const result: DiffDecoration[] = [];
    const index = p.match,
      matches = hits();
    // Bound the number of decorations crossing the native bridge for very broad regexes.
    const first = Math.max(0, Math.min(index - 500, matches.length - 1000));
    for (let i = first; i < Math.min(first + 1000, matches.length); i++) {
      const hit = matches[i];
      const mark = (side: DiffLineRange["side"], line: number) =>
        result.push({
          side,
          path: source().path,
          range: { start: { line, column: hit.from }, end: { line, column: hit.to } },
          class: i === index ? "text-[#181818]" : undefined,
          style: { backgroundColor: i === index ? "#f6ac39" : "#e8b93644" },
        });
      mark(hit.side, hit.line);
      if (hit.context) mark("old", hit.old! - 1);
    }
    return result;
  });
  effect(() => {
    const hit = hits()[p.match], path = source().path;
    if (!hit) return;
    const timer = setTimeout(() => {
      p.reveal(0);
      view?.revealLine(hit.side, hit.line, { path, vertical: "center", animated: false });
    }, 0);
    return () => clearTimeout(timer);
  });

  const remaining = (gap: number) => {
    const h = hunks(p.file)[gap];
    return h ? h.end - h.start + 1 - (expanded().get(h)?.length ?? 0) : 0;
  };
  async function expand(gap: number, limit: number) {
    if (loading() || !p.loadContext) return;
    const file = p.file, h = hunks(file)[gap];
    const already = expanded().get(h) ?? [];
    const end = h.end - already.length, start = Math.max(h.start, end - limit + 1);
    loading.set(h); error.set("");
    try {
      const lines = await p.loadContext(start, end);
      if (disposed || file !== p.file) return;
      if (lines.length !== end - start + 1) throw new Error(t("文件已变化，请刷新。", "File changed. Refresh the review."));
      const next = new Map(expanded()).set(h, lines.concat(already));
      contexts.set(file, next); expanded.set(next);
    } catch (e) { if (!disposed && file === p.file) error.set(String(e)); }
    finally { if (!disposed && file === p.file) loading.set(null); }
  }

  function select(range: DiffLineRange | null) {
    selection.set(range);
    if (range) active.set(p.file);
    else if (active() === p.file) active.set(null);
  }
  function close() { select(null); view?.setSelectedLines(null); }
  modalEscape(()=>p.enabled!==false && active()===p.file && !!selection(),close);
  function comment(range: DiffLineRange) {
    select(range); view?.setSelectedLines(range); editing.set(true);
  }
  const selected = computed(() => {
    const range = selection();
    if (!range) return null;
    const { side, start, end } = range, lines = source()[side].slice(start, end + 1);
    if (!lines.length) return null;
    const first = lines[0][side]!, line = lines.at(-1)![side]!;
    return { side, first, line, label: first === line ? String(line) : `${first}–${line}`, code: lines.map(l => l.text).join("\n") };
  });
  function quote() {
    const sel = selected();
    if (!sel) return;
    const language = /\.(\w+)$/.exec(p.file.path)?.[1] ?? "";
    const fence = sel.code.includes("```") ? "~~~~" : "```";
    close();
    p.onQuote(`${p.file.path}#L${sel.label.replace("–","-")}\n${fence}${language}\n${sel.code}\n${fence}`);
  }
  function save() {
    const sel = selected(), text = draft().trim();
    if (!sel || !text) return;
    p.onComment({ kind: "code", path: p.file.path, start: sel.first, end: sel.line, side: sel.side, text: sel.code, comment: text });
    close();
  }
  effect(() => {
    if (p.enabled===false || active() !== p.file || !selection() || editing()) return;
    return keymap.bind({ "mod+l": quote, c: () => editing.set(true) }, { when: "notEditing" });
  });
  const annotations = computed(() => {
    const items: DiffAnnotation[] = [];
    p.comments.forEach(({ end: line, side }, i) => {
      const index = source()[side].findIndex((l) => l[side] === line);
      if (index >= 0) items.push({ id: String(i), side, line: index });
    });
    const range = selection();
    if (range && active() === p.file)
      items.push({ id: "selection", side: range.side, line: range.end });
    return items;
  });
  const viewport = signal(0);
  const card = () => ({
    maxWidth: Math.max(0, viewport() / (p.split ? 2 : 1) - 24),
    marginHorizontal: 12,
    marginVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.surface,
  });
  const annotation = (id: string) =>
    id !== "selection" ? (
      <View style={{ ...row, ...card(), padding: 9 }}>
        <Text style={{ flex: 1, color: colors.text, fontSize: 13, userSelect: "text" }}>
          {p.comments[Number(id)]?.comment}
        </Text>
        <Button
          label={t("删除", "Delete")}
          variant="ghost"
          size="small"
          onPress={() => p.onRemove(p.comments[Number(id)])}
        />
      </View>
    ) : (
      <View style={{ ...card(), padding: 9, gap: 6 }}>
        <If when={editing()}>
          <Input
            autoFocus
            multiline
            testID="review-comment-input"
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.isComposing &&
                (e.modifiers.control || e.modifiers.platform)
              )
                save();
            }}
            placeholder={t("添加评论…", "Add a comment…")}
            {...inputLook({ style: { height: 74, padding: 9 } })}
          />
        </If>
        <Toolbar
          accessibilityLabel={t("所选行", "Selected lines")}
          style={{ ...row, flexWrap: "wrap" }}
        >
          <Text style={note()}>{`L${selected()?.label ?? ""}`}</Text>
          <If
            when={editing()}
            else={
              <>
                <Button
                  label={t("评论  C", "Comment  C")}
                  variant="secondary"
                  size="small"
                  onPress={() => editing.set(true)}
                />
                <Button
                  label={t("引用  Ctrl+L", "Quote  Ctrl+L")}
                  variant="secondary"
                  size="small"
                  onPress={quote}
                />
              </>
            }
          >
            <Button
              label={t("添加评论", "Add comment")}
              size="small"
              onPress={save}
              disabled={!draft().trim()}
            />
          </If>
          <Button label={t("取消", "Cancel")} variant="ghost" size="small" onPress={close} />
        </Toolbar>
      </View>
    );

  return (
    <View
      onLayout={({ bounds }) => viewport.set(bounds.size.width)}
      style={{ flexShrink: 0, minWidth: 0, maxWidth: "100%" }}
    >
      <If
        when={hunks(p.file).length}
        else={
          <Text style={{ ...note(), padding: 14 }}>
            {p.file.binary
              ? t("二进制文件", "Binary file")
              : t("没有可显示的文本差异", "No text diff available")}
          </Text>
        }
      >
        <DiffView
          ref={(r) => {
            view = r;
          }}
          patch={source().patch}
          language={p.file.path}
          layout={p.split ? "split" : "unified"}
          indicators="classic"
          lineHeight={22}
          fontSize={12.5}
          highlighting
          lineNumbers
          inline="wordAlt"
          softWrap={viewport() > 0 && viewport() < (p.split ? 900 : 540)}
          style={{ maxWidth: "100%", maxHeight: 440, flexShrink: 0 }}
          styles={{
            ...changeStyles(),
            addAnnotation: {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
            },
            lineNumber: { color: colors.muted },
            separator: { backgroundColor: alpha(colors.text, 0.045) },
            lineSelected: { backgroundColor: "#397ce933" },
          }}
          decorations={decorations()}
          annotations={annotations()}
          onLineSelectionChange={({ range }) => select(range)}
          renderAnnotation={(a) => annotation(a.id)}
          renderAddAnnotation={(range) => (
            <BaseButton
              accessibilityLabel={t("添加评论", "Add comment")}
              onPress={() => comment(range)}
              tooltip={<Tip label={t("添加评论", "Add comment")} />}
              style={{
                width: 20,
                height: 20,
                borderRadius: 5,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "#296cdb",
              }}
            >
              <Icon name="plus" size={15} weight={2} tint="#ffffff" />
            </BaseButton>
          )}
          renderSeparator={(sep) => (
            <View style={{ ...row, flex: 1, paddingHorizontal: 8 }}>
              <If
                when={p.loadContext && remaining(sep.gap) > 0 && (p.file.staged || p.file.unstaged)}
              >
                <If when={remaining(sep.gap) > 10}>
                  <BaseButton
                    disabled={!!loading()}
                    onPress={() => void expand(sep.gap, 10)}
                    style={{ paddingHorizontal: 7 }}
                  >
                    <Text style={{ ...note(), color: colors.info }}>
                      {t("↑ 10 行", "↑ 10 lines")}
                    </Text>
                  </BaseButton>
                </If>
                <BaseButton disabled={!!loading()} onPress={() => void expand(sep.gap, 2000)}>
                  <Text style={{ ...note(), color: colors.info }}>
                    {loading() === hunks(p.file)[sep.gap]
                      ? "…"
                      : remaining(sep.gap) > 2000
                        ? t("展开 2000 行", "Show 2000 lines")
                        : t(
                            `展开全部 ${remaining(sep.gap)} 行`,
                            `Show all ${remaining(sep.gap)} lines`,
                          )}
                  </Text>
                </BaseButton>
              </If>
              <Text style={{ ...note(), flex: 1, fontFamily: "monospace", numberOfLines: 1 }}>
                {sep.header || `@@ ${hunks(p.file)[sep.gap]?.next ?? 1} @@`}
              </Text>
            </View>
          )}
        />
      </If>
      <If when={error()}>
        <Text style={{ ...note(), color: colors.danger, padding: 10 }}>{error()}</Text>
      </If>
      <If when={p.file.truncated}>
        <Text style={{ ...note(), padding: 10 }}>
          {t("差异过大，仅显示部分内容。", "Large diff. Only part of this file is shown.")}
        </Text>
      </If>
    </View>
  );
}
