import { cleanup, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Editor, Input, type EditorBlock, type EditorRef, type EditorSelection } from "nsh/base";
import { alpha, Button, colors, RoundButton } from "../../../components/gallery-ui";
import { modalEscape } from "../../../components/native/modal-escape";
import type { RemoteFiles } from "../ssh-workspace/workbench-state";
import { note, row, type DetailData } from "../workspace/parts";

type PreviewProps = {
  line?: number;
  path: string;
  content: string;
  model: DetailData;
  onQuote: (text: string) => void;
  active?: boolean;
  ssh?: RemoteFiles | null;
};
type Lines = { start: number; end: number };
const label = ({ start, end }: Lines) => `L${start + 1}${end === start ? "" : `-${end + 1}`}`;

function selectedLines({ anchor, head }: EditorSelection): Lines | null {
  if (anchor.line === head.line && anchor.column === head.column) return null;
  const [first, last] = anchor.line <= head.line ? [anchor, head] : [head, anchor];
  // Selection ends are exclusive. Selecting a whole line includes its newline.
  return { start: first.line, end: Math.max(first.line, last.line - (last.column === 0 ? 1 : 0)) };
}

export function CodePreview(p: PreviewProps) {
  // A new file gets its own native selection, scroll position and fold state.
  const { store } = p.model;
  const identity = computed(() =>
    JSON.stringify([
      store.activeSessionId(),
      store.transcript().cwd,
      p.path,
      p.ssh?.selected(),
      p.ssh?.editorRevision(),
    ]),
  );
  return (
    <Each of={[identity()]} key={(key) => key}>
      {(key) => (
        <Source
          line={p.line}
          identity={key()}
          path={p.path}
          content={p.content}
          model={p.model}
          onQuote={p.onQuote}
          active={p.active}
          ssh={p.ssh}
        />
      )}
    </Each>
  );
}

function Source(p: PreviewProps & { identity: string }) {
  const { t, store } = p.model;
  const ssh = p.ssh;
  const id = ssh?.selected();
  const editable = !!ssh && ssh.current()?.kind === "file";
  const active = () => p.active !== false && !store.overlay() && !ssh?.prompt();
  const filename = () => p.path.split(/[\\/]/).pop() || p.path;
  const lines = computed(() => p.content.split(/\r?\n/));
  const selection = signal<Lines | null>(null);
  const draft = signal<Lines | null>(null);
  const text = signal("");
  const comments = computed(() => store.draftComments().flatMap((item, index) =>
    item.kind === "code" && !item.side && item.path === p.path
      ? [{ id: String(index), start: item.start - 1, end: item.end - 1, text: item.comment, item }] : []));
  const focused = signal(false);
  const within = signal(false);
  const gutter = signal<{ line: number; top: number } | null>(null);
  const toolbarTop = signal<number | null>(null);
  let editor: EditorRef | undefined;
  let hoverRequest = 0, caretRequest = 0, height = 0;

  const clearHover = () => { hoverRequest++; gutter.set(null); };
  // Resolve the real visual row rather than assuming a fixed scroll offset:
  // folds and review blocks both change the distance between source lines.
  const hover = async (point: { x: number; y: number }) => {
    const ref = editor, request = ++hoverRequest;
    if (!ref) return;
    const offset = await ref.offsetAt(point);
    if (request !== hoverRequest || offset == null) return;
    const pos = await ref.offsetToPosition(offset);
    if (request !== hoverRequest) return;
    const [box] = await ref.rangeBounds({ start: pos, end: pos });
    if (request !== hoverRequest) return;
    if (!box || point.y < box.pageBounds.origin.y || point.y >= box.pageBounds.origin.y + box.pageBounds.size.height) return clearHover();
    gutter.set({ line: pos.line, top: box.bounds.origin.y });
  };
  const locateToolbar = async () => {
    const request = ++caretRequest;
    if (!selection() || draft()) return toolbarTop.set(null);
    const box = await editor?.caretBounds();
    if (request !== caretRequest) return;
    const y = box?.bounds.origin.y ?? -1;
    toolbarTop.set(y < 0 || y >= height ? null : y >= 46 ? y - 44 : y + 26);
  };
  cleanup(() => { hoverRequest++; caretRequest++; });
  effect(() => {
    const spot = ssh?.reveal() ?? (p.line ? { id, line: p.line - 1 } : undefined);
    if (!active() || !spot || spot.id !== id) return;
    const timer = setTimeout(() => {
      const pos = { line: Math.max(0, spot.line), column: 0 };
      const head = p.line ? { ...pos, column: lines()[pos.line]?.length ?? 0 } : pos;
      editor?.setSelections([{ anchor: pos, head }]);
      editor?.revealPosition(pos, true);
      editor?.focus();
      ssh?.reveal.set(null);
    }, 0);
    return () => clearTimeout(timer);
  });

  const dismiss = () => {
    draft.set(null); text.set("");
    const line = selection()?.end;
    selection.set(null); toolbarTop.set(null);
    if (line != null) {
      const pos = { line, column: 0 };
      editor?.setSelections([{ anchor: pos, head: pos }]);
    }
    editor?.focus();
  };
  const begin = (range: Lines | null) => {
    if (!range || draft() || !active()) return;
    clearHover(); draft.set(range);
    editor?.revealPosition({ line: range.end, column: 0 }, true);
  };
  const addAt = (line: number) => {
    const range = selection();
    begin(range && line >= range.start && line <= range.end ? range : { start: line, end: line });
  };
  const save = () => {
    const range = draft(), body = text().trim();
    if (!range || !body) return;
    store.addDraftComment({ kind: "code", path: p.path, start: range.start + 1, end: range.end + 1,
      text: lines().slice(range.start, range.end + 1).join("\n"), comment: body });
    dismiss();
  };
  const quote = () => {
    const range = selection();
    if (!range) return;
    const lang = filename().match(/\.([\w+-]+)$/)?.[1].toLowerCase() ?? "";
    const code = lines().slice(range.start, range.end + 1).join("\n");
    const fence = "`".repeat((code.match(/`{3,}/g) ?? []).reduce((n, run) => Math.max(n, run.length + 1), 3));
    const message = `${p.path}#${label(range)}\n${fence}${lang}\n${code}\n${fence}`;
    dismiss();
    p.onQuote(message);
  };
  modalEscape(()=>active() && within() && !!(draft() || selection()),dismiss,true);
  effect(() => {
    if (!active() || !within()) return;
    const keys: Record<string, () => void> = {};
    if (editable && ssh && focused()) keys["mod+s"] = ssh.save;
    if (focused() && selection() && !draft()) {
      if (!editable) keys.c = () => begin(selection());
      keys["mod+l"] = quote;
    }
    if (Object.keys(keys).length) return keymap.bind(keys, { when: "always", forFocus: true, overFocused: true });
  });

  const blocks = computed(() => {
    const list: EditorBlock[] = comments().map(c => ({ id: c.id, line: c.end, height: 92 }));
    const pending = draft();
    if (pending && active()) list.push({ id: "draft", line: pending.end, height: 128 });
    return list;
  });
  const marks = computed(() => {
    const pending = draft();
    return (pending ? [...comments(), pending] : comments()).map(({ start, end }) => ({
      range: { start: { line: start, column: 0 }, end: { line: end, column: lines()[end]?.length ?? 0 } },
      lineStyle: { backgroundColor: alpha(colors.accent, .07) },
      gutter: { style: { backgroundColor: colors.accent } },
    }));
  });
  // Native blocks span the longest code line, not necessarily the visible pane.
  const viewport = signal(0);
  const card = () => ({ flex: 1, maxWidth: Math.max(0, viewport() - 112), marginVertical: 6, marginHorizontal: 10, padding: 9, gap: 6, borderRadius: 10,
    backgroundColor: colors.surface, borderColor: alpha(colors.accent, .3), borderWidth: 1 });
  const renderBlock = ({ id }: EditorBlock) => {
    if (id === "draft") return <View style={card()}>
      <Input autoFocus multiline value={text()} onChange={({ value }) => text.set(value)}
        accessibilityLabel={t("行评论", "Line comment")} placeholder={t("添加评论…", "Add a comment…")}
        style={{ flex: 1, color: colors.text, fontSize: 13, lineHeight: 19, placeholderColor: colors.faint }} />
      <View style={{ ...row, gap: 5 }}>
        <Text style={{ ...note(), flex: 1 }}>{label(draft() ?? { start: 0, end: 0 })}</Text>
        <Button variant="ghost" size="small" label={t("取消", "Cancel")} onPress={dismiss} />
        <Button size="small" label={t("评论", "Comment")} disabled={!text().trim()} onPress={save} />
      </View>
    </View>;
    const comment = comments().find(c => c.id === id);
    if (!comment) return <View />;
    return <View style={card()}>
      <View style={row}>
        <Text style={{ ...note(), flex: 1 }}>{`${t("评论", "Comment")} · ${label(comment)}`}</Text>
        <RoundButton variant="secondary" size={22} icon="trash" label={t("删除评论", "Delete comment")}
          onPress={() => store.removeDraftComment(comment.item)} />
      </View>
      <Scroll style={{ flex: 1 }}><Text style={{ color: colors.text, fontSize: 13, lineHeight: 18, userSelect: "text" }}>{comment.text}</Text></Scroll>
    </View>;
  };

  return (
    <View
      style={{ flex: 1, overflow: "hidden" }}
      onFocusIn={() => within.set(true)}
      onFocusOut={() => within.set(false)}
      onMouseLeave={clearHover}
      onLayout={({ bounds }) => {
        height = bounds.size.height;
        viewport.set(bounds.size.width);
        void locateToolbar();
      }}
    >
      <Editor
        testID={ssh ? "ssh-editor" : "file-preview-source"}
        ref={(ref) => {
          editor = ref;
        }}
        value={p.content}
        language={filename()}
        readOnly={!editable || !!ssh?.prompt()}
        highlighting
        lineNumbers
        folding
        indentGuides
        onChange={(e) => {
          if (id && editable) ssh?.edit(id, e.value);
        }}
        accessibilityLabel={p.path}
        placeholder={t("空文件", "Empty file")}
        fontSize={13}
        lineHeight={22}
        softWrap={false}
        style={{ flex: 1 }}
        styles={{
          gutter: { paddingLeft: 23 },
          lineNumber: { color: colors.faint },
          activeLineNumber: { color: colors.text },
        }}
        blocks={blocks()}
        renderBlock={renderBlock}
        decorations={marks()}
        onLineNumberPress={({ line }) => addAt(line)}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        onMouseMove={({ pagePosition, position, pressedButton }) => {
          if (position.x > 96 || pressedButton || draft() || !active()) {
            clearHover();
            return;
          }
          void hover(pagePosition);
        }}
        onSelectionChange={({ selections }) => {
          selection.set(selections.length === 1 ? selectedLines(selections[0]) : null);
          void locateToolbar();
        }}
        onScroll={() => {
          clearHover();
          void locateToolbar();
        }}
      />
      <If when={active() && gutter() && !draft()}>
        <View style={{ position: "absolute", left: 2, top: (gutter()?.top ?? 0) + 1 }}>
          <RoundButton
            icon="plus"
            size={20}
            label={t("添加行评论", "Add line comment")}
            onPress={() => {
              const target = gutter();
              if (target) addAt(target.line);
            }}
          />
        </View>
      </If>
      <If when={active() && selection() && !draft() && toolbarTop() != null}>
        <View
          style={{
            ...row,
            position: "absolute",
            top: toolbarTop() ?? 0,
            right: 14,
            gap: 3,
            padding: 3,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.raised,
          }}
        >
          <Button
            size="small"
            variant="ghost"
            label={editable ? t("评论", "Comment") : t("评论  C", "Comment  C")}
            onPress={() => begin(selection())}
          />
          <Button
            size="small"
            variant="ghost"
            label={t("引用  Ctrl+L", "Quote  Ctrl+L")}
            onPress={quote}
          />
        </View>
      </If>
    </View>
  );
}
