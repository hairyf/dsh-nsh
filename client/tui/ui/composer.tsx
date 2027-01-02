import { emptyPromptAction } from "../../registry/terminal";
import { localWorkspace } from "../../shared/workspace-access";
import { panelCommandSlot } from "../../inject/panels";
import {
  batch,
  cleanup,
  computed,
  effect,
  type InputRef,
  keymap,
  linkedSignal,
  platform,
  signal,
  Storage,
  Text,
  untracked,
  View,
  windowSize,
} from "nsh";
import { Tip } from "../../components/gallery-ui/tip";
import { listRow } from "../../components/gallery-ui/look/surface";
import { Button, Editor, type EditorRef, type EditorSelection, Input } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { terminalActions, beforeSend } from "../../inject/terminal-actions";
import { IMAGE_LIMIT, sessionToken, type DraftImage } from "../../shared/prompt-images";
import { listedMentions, sessionMatches } from "../../shared/mentions";
import type { FileEntry } from "../../shared/domain-types";
import { ImageStrip, promptPaste } from "../prompt/images";
import { writeClipboard } from "../prompt/clipboard";
import { imageInspectorOpen } from "../prompt/image-inspector";
import { SHORTCUT_SPECS, shortcutKeys } from "../../shared/keymap-config";
import { resolveSlashCommand, searchSlashCommands } from "../../shared/slash-commands";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { quitTui } from "../utils/quit";
import {
  caret, completeMention, type Draft, draftOf, editorSelection, erase, isBigInput, mentionAtCaret, nativeEdit,
  projectedText, type Range, replaceSelection, sanitizePastedText, undoStack,
} from "../prompt/editor";
import { type HistoryEntry, historyEntries, historyStep, lastQueuedPrompt, mergeHistory, projectKey, readableAge, searchHistory } from "../prompt/history";
import { arrowTarget, type Direction, interruptTarget, motionTarget } from "../prompt/navigation";
import { vimCommand } from "../prompt/vim";
import { promptDocument, promptEdges, stopTurn } from "../status/prompt";
import { TuiInput, type TuiInputRef } from "./tui-input";
import { choiceWheel } from "./choice-wheel";

interface ComposerProps {
  store: DshStore;
  onPreview?: (file: DraftImage) => void;
  expanded: () => boolean;
  vimNormal: () => boolean;
  onToggleExpand: () => void;
  onToggleVimNormal: () => void;
  onCommandRoute: (cmd: string, arg: string) => void;
  enabled?: () => boolean;
  registerPromptKey?: (handler: (key: string) => boolean) => void;
  registerPromptFocus?: (focus: () => void) => void;
  takeInitialCaret?: () => number | undefined;
}

interface FileCandidate { path: string; isDir: boolean }
interface Suggestion { title: string; detail: string; value: string; dir?: boolean; session?: boolean }
type Placement = "steer" | "interrupt" | "queue";

// The session store owns draft text, including a first send waiting on a host
// snapshot. An editor may unmount while the same store continues to receive it.
const recorded = new WeakMap<DshStore, readonly string[]>();
const HISTORY_KEY = "dsh.tui.prompt-history.v1";
const terminal = platform.idiom === "terminal";
const line = { height: CELL_HEIGHT, lineHeight: CELL_HEIGHT, numberOfLines: 1, textOverflow: "clip", flexShrink: 0 } as const;
const muted = "text-xs font-mono text-muted-foreground";
const bold = "text-xs font-mono font-bold text-foreground";

export function TuiComposer(props: ComposerProps) {
  const store = props.store;
  const lang = () => store.settings().lang;
  const t = (en: string, zh: string) => localized(lang(), en, zh);
  const enabled = () => props.enabled?.() ?? (!store.overlay() && !imageInspectorOpen(store));
  const running = () => store.transcript().running;
  const normal = () => store.settings().vimMode && props.vimNormal();
  const cwd = computed(() => store.transcript().cwd ?? store.workspaces()[0]?.path ?? "");
  const workspace = computed(() => projectKey(cwd()));
  const width = signal(0);
  const frameColumns = computed(() => Math.floor((width() || windowSize().width) / CELL_WIDTH));
  const edges = computed(() => promptEdges(frameColumns()));
  const columns = computed(() => Math.max(1, frameColumns() - 6 - (store.settings().vimMode ? 7 : 0)));
  const height = signal(CELL_HEIGHT);
  const focused = signal(false);
  const composing = signal(false);
  let editor: InputRef | undefined;
  let terminalEditor: EditorRef | undefined;
  let search: TuiInputRef | undefined;
  let handoff = props.takeInitialCaret?.();
  const selection = signal<Range>(caret(handoff ?? store.draft().length));
  const block = signal<Range | null>(null);
  const peek = signal(false);
  let editorText = store.draft();
  const draft = (): Draft => ({ text: store.draft(), selection: selection(), block: block() });
  const visibleText = computed(() => projectedText(store.draft(), block()));
  const document = computed(() => promptDocument(visibleText()));
  // Native input may be several keystrokes ahead of its JS change reports.
  // Only project programmatic edits back, before moving the selection.
  let nativeText = visibleText();
  function syncEditor(text: string) {
    if (!terminalEditor || nativeText === text) return;
    nativeText = text;
    terminalEditor.setValue(text);
  }
  const cursor = editorSelection(range => selection.set(range), range => {
    if (terminalEditor) {
      syncEditor(visibleText());
      terminalEditor.setSelections([document().selection(range)]);
    }
    else editor?.setSelection(range.start, range.end);
  });
  const moveCaret = (at: number) => cursor.set({ ...draft(), selection: caret(at) });
  const undo = undoStack();
  const vimUndo = undoStack();
  let deleting = false;
  let lastEscape = 0;
  let lastEnter = 0;
  const exitPending = signal(false);
  let exitTimer: ReturnType<typeof setTimeout> | undefined;
  function disarmExit() {
    if (exitTimer !== undefined) clearTimeout(exitTimer);
    exitTimer = undefined;
    exitPending.set(false);
  }
  cleanup(() => { if (exitTimer !== undefined) clearTimeout(exitTimer); });
  const selected = signal(0);
  const dock = signal<string | null>(null);
  const dismissedMention = signal<number | null>(null);
  const searching = signal(false);
  const query = signal("");
  const history = signal<HistoryEntry[]>([]);
  const walking = signal(-1);
  let original: Draft | undefined;
  let disposed = false;
  let revision = 0;
  const focus = () => {
    if (enabled() && !disposed) (searching() ? search : terminalEditor ?? editor)?.focus();
  };
  props.registerPromptFocus?.(focus);
  // Read-only transitions (panel, dialog, history) can blur the native editor.
  // Restore only when this prompt owns keys again, not during a modal or IME.
  effect(() => {
    if (!terminal || !enabled() || normal() || searching() || composing() || focused()) return;
    const timer = setTimeout(focus, 0);
    return () => clearTimeout(timer);
  });

  // Native Storage orders operations. Merge prompts submitted while the first
  // read was outstanding before the first write, even on a fast scene change.
  const ready = Storage.getItem(HISTORY_KEY).then((raw) => {
    history.set(mergeHistory([...history(), ...historyEntries(raw)]));
  }, () => {
    if (!disposed) store.showNotice(t("History", "历史"), t("Could not load input history.", "无法读取输入历史。"), "warning");
  });
  function remember(text: string, project: string) {
    history.set(mergeHistory([{ text, project, ts: Date.now() }, ...history()]));
    void ready.then(() => Storage.setItem(HISTORY_KEY, JSON.stringify(history()))).catch(() => {
      if (!disposed) store.showNotice(t("History", "历史"), t("History is available this session only.", "本次输入历史仅在当前会话可用。"), "warning");
    });
  }

  effect(() => {
    const delivered = store.inputHistory();
    if (recorded.get(store) === delivered) return;
    recorded.set(store, delivered);
    if (delivered[0]) untracked(() => remember(delivered[0], workspace()));
  });

  function apply(next: Draft, mode: { typed: string } | "step" | "silent" | "recall" | "vim" = "step") {
    const before = draft();
    disarmExit();
    revision++;
    if (mode === "vim") vimUndo.push(before, next);
    if (mode === "step" || typeof mode === "object") undo.push(before, next, typeof mode === "object");
    batch(() => {
      if (mode !== "recall") { walking.set(-1); original = undefined; }
      if (mode === "recall") { undo.clear(); vimUndo.clear(); }
      if (before.text !== next.text) dismissedMention.set(null);
      block.set(next.block);
      peek.set(false);
      editorText = next.text;
      store.draft.set(next.text);
      cursor.set(next, typeof mode === "object" ? mode.typed : undefined);
      selected.set(0);
      dock.set(null);
    });
    lastEscape = 0;
  }

  const sid = () => store.activeSessionId();
  const sessionKey = computed(() => sid() ?? `draft:${workspace()}`);
  let boundTo = sessionKey();
  effect(() => {
    const next = sessionKey();
    const text = store.draft();
    // A palette, side panel or rewind fill replaces the draft even within the
    // same session. An old caret/fold may still fit but belongs to other text.
    if (next === boundTo && text === editorText) return;
    boundTo = next;
    editorText = text;
    untracked(() => {
      // Never write to store.draft here: session changes can occur between
      // createSession() and the matching first sessions/get response.
      revision++;
      disarmExit();
      lastEscape = 0;
      searching.set(false);
      composing.set(false);
      dismissedMention.set(null);
      deleting = false;
      block.set(null);
      cursor.set(draftOf(text));
      selected.set(0);
      walking.set(-1);
      original = undefined;
      dock.set(null);
      undo.clear();
      vimUndo.clear();
    });
  });
  cleanup(() => { disposed = true; });
  effect(() => {
    if (props.expanded()) {
      untracked(unfold);
      peek.set(false);
      searching.set(false);
    }
  });

  const inline = () =>
    !searching() &&
    !props.expanded() &&
    !block() &&
    !normal() &&
    !composing() &&
    selection().start === selection().end;
  const mention = computed(() =>
    inline() ? mentionAtCaret(store.draft(), selection().start, dismissedMention()) : null,
  );
  const fileQuery = computed(() => mention()?.query.replace(/\\/gu, "/") ?? null);
  const searchTarget = computed(() => {
    const path = cwd();
    const needle = fileQuery();
    return needle !== null && localWorkspace(store, path) ? { path, needle, scope: store.deviceScope(), session: store.activeSessionId() } : null;
  });
  const candidates = linkedSignal<FileCandidate[]>(() => {
    searchTarget();
    return [];
  });
  effect(() => {
    const target = searchTarget();
    if (!target) return;
    // Search walks the workspace in Rust. Only request the last typed prefix.
    const timer = setTimeout(() => {
      if (disposed || target !== searchTarget()) return;
      if (!target.needle || target.needle.includes("/")) {
        const parts = target.needle.split("/");
        const prefix = parts.pop() ?? "";
        const path = parts.join("/");
        const entries = store.call<FileEntry[]>("files/list", { cwd: target.path, path });
        candidates.set(listedMentions(entries ?? [], path, prefix));
        return;
      }
      const files = store.call<FileCandidate[]>("files/search", {
        cwd: target.path,
        query: target.needle,
        limit: 50,
      });
      candidates.set(files ?? []);
    }, 75);
    return () => clearTimeout(timer);
  });

  const commandQuery = computed(() => inline() && /^\/[^\s]*$/u.test(store.draft()) ? store.draft() : null);
  const matches = computed(() => searchHistory(history(), workspace(), query()));
  const rows = computed((): Suggestion[] => {
    if (searching()) return matches().map((e) => ({
      title: e.text.replace(/\n/gu, " ↵ "), detail: readableAge(e.ts, lang().startsWith("zh")), value: e.text,
    }));
    const term = fileQuery();
    if (term !== null) {
      const options = candidates().map((file): Suggestion => ({
        title: file.path + (file.isDir ? "/" : ""), detail: file.isDir ? t("directory", "目录") : "", value: file.path, dir: file.isDir,
      }));
      options.splice(4, 0, ...sessionMatches(store, term).map(row => ({
        title: row.title || row.id, detail: t("chat", "会话"), value: sessionToken(row.id, row.title), session: true,
      })));
      return options;
    }
    const input = commandQuery();
    if (input === null) return [];
    return searchSlashCommands(input, lang(), store.slashContributions()).map((cmd) => ({
      title: (cmd.source === "skill" ? cmd.name : "/" + cmd.name) + (cmd.source !== "skill" && cmd.usage ? " " + cmd.usage : ""),
      detail: cmd.groupLabel ? `[${cmd.groupLabel}] ${cmd.description}` : cmd.description,
      value: "/" + cmd.name,
    }));
  });
  const index = () => Math.max(0, Math.min(rows().length - 1, selected()));
  const rowCount = computed(() => Math.max(2, Math.min(8, Math.floor(windowSize().height / CELL_HEIGHT) - 12)));
  const start = computed(() => Math.max(0, Math.min(rows().length - rowCount(), index() - Math.floor(rowCount() / 2))));
  const shown = computed(() => rows().slice(start(), start() + rowCount()));
  const menuOpen = () => searching() || rows().length > 0;
  const scrollMenu = choiceWheel(index, () => rows().length, selected.set);
  function move(delta: number) {
    const total = rows().length;
    if (total) selected.set((index() + delta + total) % total);
  }
  function closeHistory() {
    searching.set(false);
    composing.set(false);
    query.set("");
    selected.set(0);
    focus();
  }
  function openHistory() {
    if (composing()) return;
    if (searching()) { move(1); return; }
    selected.set(0);
    query.set("");
    searching.set(true);
  }
  function recall(arrow: Direction) {
    const list = searchHistory(history(), workspace(), "");
    const next = historyStep(list, store.transcript().queue, walking(), arrow);
    if (!next) return;
    if (walking() < 0) original = draft();
    walking.set(next.index);
    if (!next.entry) {
      apply(original ?? draftOf(""), "recall");
      original = undefined;
    } else {
      if (next.withdraw) withdraw(next.withdraw.id);
      apply(draftOf(next.entry.text), "recall");
    }
  }

  function stop() {
    stopTurn(store);
  }
  function interrupt(key: "c" | "d") {
    if (!enabled() || searching() || composing()) return;
    const current = draft();
    const action = interruptTarget(current, running(), key);
    if (action === "host" && store.draftImages().length) { store.removeImage(store.draftImages().length - 1); return; }
    if (action === "host" && terminal) {
      // A focused Editor otherwise consumes both of the TUI's exit chords
      // (copy line / add selection). Never quit on a single idle press.
      if (exitPending()) quitTui();
      else {
        exitPending.set(true);
        exitTimer = setTimeout(disarmExit, 3000);
      }
      return;
    }
    disarmExit();
    if (action === "stop") stop();
    else if (action === "clear") {
      undo.clear();
      vimUndo.clear();
      apply(draftOf(""), "silent");
      if (props.expanded()) props.onToggleExpand();
    } else if (action === "copy") {
      // Copy the source, not the folded replacement glyph. Keep the selection.
      const { start, end } = current.selection;
      const failed = () => {
        if (!disposed)
          store.showNotice(
            t("Copy", "复制"),
            t("Could not write to the clipboard.", "无法写入剪贴板。"),
            "warning",
          );
      };
      void writeClipboard(store, current.text.slice(start, end)).then((result) => {
        if (result === "failed") failed();
      }, failed);
    }
  }
  async function withdraw(id: string) {
    const entry = store.transcript().queue.find((item) => item.id === id);
    if (!entry || !sid()) return;
    const label = t("Queued", "排队");
    // Do not lose opaque attachments: the text editor has no restaging API.
    if (
      entry.sourceKind !== "user" ||
      entry.attachments.length ||
      !entry.text ||
      !entry.inboxId ||
      (await store.sessionCommand("sessions/updateQueue", {
        sessionId: sid(),
        op: "remove",
        id,
      })) === null
    ) {
      store.showNotice(
        label,
        t("Could not withdraw the queued copy.", "未能撤回队列中的消息。"),
        "warning",
      );
      return;
    }
    store.showNotice(label, t("Message withdrawn for editing.", "已撤回消息，可重新编辑。"));
    return entry;
  }
  async function retract(id: string, replace = false) {
    if (!enabled() || composing() || searching() || (!replace && store.draft())) return;
    const previous = store.draft();
    const entry = await withdraw(id);
    if (!entry || disposed) return;
    apply(draftOf(store.draft() === previous ? entry.text : store.draft() + "\n" + entry.text));
    focus();
  }
  function pullBackLast() {
    dock.set(null);
    const last = lastQueuedPrompt(store.transcript().queue);
    if (last) retract(last.id, true);
  }
  function clearQueue() {
    if (!sid()) return;
    void store.sessionCommand("sessions/updateQueue", { sessionId: sid(), op: "clear" });
    dock.set(null);
  }

  function submit(raw: string, mode?: Placement) {
    const text = raw.trim();
    if (!enabled() || composing() || store.sending() || clipboard.busy() || tools.active()) return;
    const hasImages = store.draftImages().length > 0;
    const slot = panelCommandSlot(store, /^\/(\S+)/.exec(text)?.[1].toLowerCase());
    if (slot?.attachmentWarning && (hasImages || store.quotedText())) {
      store.showNotice(slot.label, t(...slot.attachmentWarning), "warning");
      return;
    }
    if (!text && !hasImages) {
      if (!mode && store.canResumeQueue()) store.resumeQueue();
      else if (props.expanded()) props.onToggleExpand();
      return;
    }
    beforeSend(store);
    const project = workspace();
    const prior = store.inputHistory();
    editor?.commitComposition();
    const result = hasImages ? store.submit(text, mode, true) : store.sendPrompt(text, mode, props.onCommandRoute);
    if (!result && hasImages && !store.notice()) store.showNotice("DSH", t("Could not send. Your attachments and draft were kept.", "发送失败，已保留附件与草稿。"), "warning");
    if (!result || store.sending()) return;
    if (text.startsWith("/") && !/^\/(?:feedback|share)(?:\s|$)/i.test(text) && store.inputHistory() === prior) remember(text, project);
    if (disposed) return;
    undo.clear();
    vimUndo.clear();
    if (props.expanded()) props.onToggleExpand();
    focus();
  }
  function pick(row: Suggestion, complete = false) {
    if (!enabled() || composing()) return;
    const token = mention();
    if (searching()) {
      closeHistory();
      walking.set(-1);
      original = undefined;
      apply(draftOf(row.value), "recall");
    } else if (token && row.session) {
      const prefix = store.draft().slice(0, token.start) + row.value + " ";
      apply(draftOf(prefix + store.draft().slice(token.end), prefix.length));
    } else if (token) apply(completeMention(store.draft(), token, row.value, !!row.dir));
    else if (complete) apply(draftOf(row.value + " "));
    else { submit(row.value); return; }
    focus();
  }
  function enter() {
    if (!enabled() || composing()) return;
    const now = Date.now();
    if (now - lastEnter < 80) return;
    lastEnter = now;
    const row = rows()[index()];
    if (row) {
      const query = commandQuery();
      const exact = query && resolveSlashCommand(query, store.slashContributions());
      pick(row, !!query && (!exact || "/" + exact.name !== row.value));
    } else if (dock()) retract(dock()!);
    else if (!searching()) submit(store.draft());
  }

  function unfold() {
    if (!block()) return;
    block.set(null);
    cursor.set(draft());
  }
  function toggleFold() {
    peek.set(false);
    if (block()) unfold();
    else if (!props.expanded() && isBigInput(store.draft())) {
      block.set({ start: 0, end: store.draft().length });
      moveCaret(store.draft().length);
    }
    focus();
  }
  const foldedText = computed(() => {
    const b = block();
    return b ? store.draft().slice(b.start, b.end) : "";
  });
  const chip = computed(() => {
    const body = foldedText();
    const lines = body.split("\n");
    const stats = t(`${lines.length} lines · ${body.length} chars`, `${lines.length} 行 · ${body.length} 字`);
    return truncateCells(`▸ ${stats}  ${lines[0]}`, columns());
  });

  function escape(): boolean {
    if (!enabled() || composing()) return false;
    if (tools.active()) tools.cancel();
    else if (searching()) closeHistory();
    else if (mention() && rows().length) dismissedMention.set(mention()!.start);
    else if (commandQuery() && rows().length) apply(draftOf(""));
    else if (dock()) dock.set(null);
    else if (selection().start !== selection().end) moveCaret(selection().end);
    else if (props.expanded()) props.onToggleExpand();
    else if (block()) toggleFold();
    else if (store.draftImages().length) store.removeImage(store.draftImages().length - 1);
    else if (!store.settings().vimMode && store.quotedText()) store.quotedText.set(null);
    else if (store.settings().vimMode && !normal() && !menuOpen()) props.onToggleVimNormal();
    else if (normal()) deleting = false;
    else if (running() && (store.transcript().queue.length || !store.draft())) stop();
    else if (isBigInput(store.draft())) toggleFold();
    else if (store.draft()) apply(draftOf(""));
    else if (Date.now() - lastEscape <= 3000) {
      lastEscape = 0;
      store.overlay.set(emptyPromptAction.name);
    } else {
      lastEscape = Date.now();
      store.showNotice("Esc", t(...emptyPromptAction.shortcut));
    }
    return true;
  }
  props.registerPromptKey?.((key) => key.toLowerCase() === "escape" && !disposed && escape());

  function target(step: Direction) {
    if (searching()) return "menu";
    if (props.expanded() || normal()) return "native";
    const menu = !rows().length ? null : mention() ? "files" : "commands";
    return arrowTarget(draft(), step, menu, walking() >= 0);
  }
  function arrow(step: Direction) {
    if (!enabled() || composing()) return;
    const action = target(step);
    if (action === "native") return;
    if (action === "menu") { move(step); return; }
    if (typeof action === "number") { moveCaret(action); return; }
    const queue = store.transcript().queue;
    if (!running() && !store.draft() && queue.length && (dock() || step < 0)) {
      const i = queue.findIndex((item) => item.id === dock());
      dock.set(queue[i < 0 ? queue.length - 1 : (i + step + queue.length) % queue.length].id);
      return;
    }
    recall(step);
  }
  function newline() {
    if (enabled() && !searching() && !composing()) apply(replaceSelection(draft(), "\n"));
  }
  function tab() {
    const row = rows()[index()];
    if (row) pick(row, true);
    else if (props.expanded()) apply(replaceSelection(draft(), "    "));
    else if (running() && (store.draft().trim() || store.draftImages().length)) submit(store.draft(), "queue");
  }
  function pasteText(text: string) {
    const clean = sanitizePastedText(text);
    if (clean) apply(replaceSelection(draft(), clean, !props.expanded()));
  }
  const clipboard = promptPaste(store, () => enabled() && focused() && !searching() && !normal() && !composing(), pasteText, () => revision);
  effect(() => {
    if (!store.draftImages().length) return;
    dock.set(null);
    disarmExit();
  });
  function change({ value }: { value: string }) {
    if (!enabled() || searching() || normal() || value === visibleText()) return;
    if (value === "?" && !store.draft() && !props.expanded()) {
      syncEditor("");
      store.overlay.set("help");
      return;
    }
    apply(nativeEdit(draft(), value), { typed: value });
  }
  function editorMoved({ selections }: { selections: EditorSelection[] }) {
    const primary = selections[selections.length - 1];
    if (!primary) return;
    // A prompt has one selection; a code editor can add extra carets.
    if (selections.length > 1) terminalEditor?.setSelections([primary]);
    cursor.observe(draft(), document().range(primary));
  }
  function promptFocused() {
    focused.set(true);
    // Mounting the native value can report a default selection after ref attachment.
    // Consume the launchpad offset once, after autofocus, never on later refocus.
    const at = handoff;
    handoff = undefined;
    if (at !== undefined && revision === 0) moveCaret(at);
  }
  function attach(ref: EditorRef) {
    terminalEditor = ref;
    // Editor starts at (0, 0), even for a draft carried from the launchpad.
    if (visibleText()) ref.setSelections([document().selection(selection())]);
  }
  function vim(key: string) {
    const command = deleting ? "d" + key : key;
    deleting = command === "d";
    if (deleting) return;
    if (command === "u") {
      const prev = vimUndo.pop();
      if (prev) apply(prev, "silent");
      return;
    }
    const result = vimCommand(store.draft(), selection().start, command);
    apply(draftOf(result.text, result.pos), "vim");
    if (result.insert) props.onToggleVimNormal();
  }

  // Native key bindings consume their key even if the callback does nothing.
  // Bind only the arrows we own; otherwise the OS moves the multiline caret.
  const boundaries = computed(() => (target(-1) === "native" ? 0 : 1) | (target(1) === "native" ? 0 : 2));
  const hasText = computed(() => !!store.draft() || !!store.draftImages().length);
  effect(() => {
    if (!enabled() || composing() || (!focused() && !searching())) return;
    const bindings: Record<string, () => void> = {};
    const motions: Record<string, () => void> = {};
    const keys = (id: string) => shortcutKeys(SHORTCUT_SPECS.find((spec) => spec.id === id)!, store.settings().shortcuts);
    for (const key of keys("history")) bindings[key] = openHistory;
    if (!props.registerPromptKey) bindings.escape = escape;
    if (boundaries() & 1) motions.up = () => arrow(-1);
    if (boundaries() & 2) motions.down = () => arrow(1);
    if (searching()) {
      bindings["ctrl+c"] = closeHistory;
      bindings["ctrl+d"] = closeHistory;
    } else {
      if (terminal || running() || hasText()) bindings["ctrl+c"] = () => interrupt("c");
      if (terminal || running()) bindings["ctrl+d"] = () => interrupt("d");
      if (terminal) {
        // Editor's Enter and Tab otherwise insert a line and indent. Keep its
        // native Enter only in the expanded editor; it owns soft wrap there.
        if (!props.expanded()) bindings.enter = enter;
        bindings["shift+tab"] = () => {
          if (menuOpen() || composing() || props.expanded()) return;
          const session = store.transcript();
          // The host has separate plan and permission commands, not an atomic
          // mode cycle. Never escalate permissions on a navigation keystroke.
          if (!store.activeSessionId() || session.backend !== "dsh") props.onCommandRoute("permission", "");
          else if (session.planMode) store.overlay.set("plan");
          else if (session.permission === "workspace-write") store.executeSlashCommand("/plan on");
          else props.onCommandRoute("permission", "");
        };
      }
      bindings["mod+enter"] = () => submit(store.draft(), props.expanded() ? undefined : "interrupt");
      bindings["alt+up"] = pullBackLast;
      bindings["ctrl+j"] = bindings["alt+enter"] = newline;
      for (const key of keys("newline")) bindings[key] = newline;
      motions.home = () => moveCaret(motionTarget(draft(), "home"));
      motions.end = () => moveCaret(motionTarget(draft(), "end"));
      motions["mod+left"] = motions["alt+left"] = () =>
        moveCaret(motionTarget(draft(), "previous"));
      motions["mod+right"] = motions["alt+right"] = () => moveCaret(motionTarget(draft(), "next"));
      for (const key of keys("undo"))
        bindings[key] = () => {
          const previous = undo.pop();
          if (previous) apply(previous, "silent");
        };
      if (!normal()) {
        if (store.draft())
          bindings["ctrl+a"] = () => {
            cursor.set({ ...draft(), selection: { start: 0, end: store.draft().length } });
          };
        // Bracketed paste stays on the native route. NSH terminal clipboard
        // events are text-only, so an explicit shortcut also checks for images.
        for (const key of keys("paste"))
          if (terminal || key !== "ctrl+v") bindings[key] = clipboard.shortcut;
        if (store.draftImages().length)
          bindings["alt+delete"] = () => store.removeImage(store.draftImages().length - 1);
        bindings["mod+u"] = () => apply(erase(draft(), "start"));
        bindings["mod+k"] = () => apply(erase(draft(), "end"));
        bindings["mod+w"] = () => apply(erase(draft(), "word"));
        bindings["alt+backspace"] = bindings["mod+w"];
      }
      if (terminal || props.expanded() || menuOpen() || running()) bindings.tab = tab;
      if (normal()) {
        for (const key of ["h", "j", "k", "l", "w", "b", "0", "i", "a", "o", "x", "u", "d"]) bindings[key] = () => vim(key);
        for (const key of ["i", "a", "o", "x"]) bindings["shift+" + key] = () => vim(key.toUpperCase());
        bindings["shift+4"] = () => vim("$");
        bindings["shift+6"] = () => vim("^");
        bindings.enter = () => { if (!props.expanded()) enter(); };
      }
    }
    const releaseMotions = keymap.bind(motions, { when: "always", overFocused: true, repeat: true });
    const releaseActions = keymap.bind(bindings, { when: "always", overFocused: true });
    return () => { releaseActions(); releaseMotions(); };
  });

  const sendLabel = () => {
    if (store.sending()) return t("Sending…", "发送中…");
    if (searching()) return t("Fill", "填入");
    if (mention() && rows().length) return t("Accept", "补全");
    if (!running()) return t("Send", "发送");
    if (store.sendMode() === "queue") return t("Queue", "排队");
    if (store.sendMode() === "interrupt") return t("Interrupt", "打断");
    return t("Steer", "引导");
  };
  const at = computed(() => document().position(selection().end));
  const readOnly = () => !enabled() || normal() || searching();
  const tools = terminalActions(
    store,
    {
      testID: "tui-composer",
      blocked: () => readOnly() || composing() || store.sending(),
      owner: () =>
        JSON.stringify([sessionKey(), store.transcript().backend, store.draftGeneration()]),
      value: store.draft,
      change: (text) => apply(draftOf(text)),
    },
    { bold, muted, line },
  );
  const inputLabel = () =>
    store.conversation().planMode
      ? t("Describe your plan", "描述你的计划")
      : t("Message", "输入消息");
  const prefix = computed(() => {
    const levels = store.currentModel()?.efforts;
    const tier = sid() ? store.transcript().effort : store.settings().defaultEffort;
    const highest = levels && levels.length > 1 && tier === levels[levels.length - 1];
    return running() ? muted : highest ? bold : "text-xs font-mono text-foreground";
  });
  const cycleMode = () => store.sendMode.set(store.sendMode() === "steer" ? "queue" : store.sendMode() === "queue" ? "interrupt" : "steer");
  const editorHint = () => t("Ctrl+Enter send · Esc collapse", "Ctrl+Enter 发送 · Esc 收起");
  const edgeClass = () =>
    store.conversation().planMode ? "text-xs font-mono text-foreground" : muted;

  return (
    <View
      onFileDrop={clipboard.drop}
      testID="tui-composer"
      class="bg-background"
      style={{ flexShrink: 0, flexGrow: props.expanded() ? 1 : 0 }}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
    >
      <If
        when={exitPending()}
        else={
          <If when={!props.expanded()}>
            <View style={{ height: CELL_HEIGHT }} />
          </If>
        }
      >
        <Text class={muted} style={line}>
          {t("Press Ctrl+C or Ctrl+D again to exit", "再按一次 Ctrl+C 或 Ctrl+D 退出")}
        </Text>
      </If>
      <If when={menuOpen()}>
        <View
          testID={
            searching() ? "tui-history-search" : mention() ? "tui-file-picker" : "tui-slash-palette"
          }
          onWheel={scrollMenu}
          class="border border-foreground bg-background"
          style={{ paddingHorizontal: CELL_WIDTH }}
        >
          <If when={searching()}>
            <Text class="text-xs font-mono font-bold text-foreground">
              {t("Input history", "输入历史")}
            </Text>
            <TuiInput
              testID="tui-history-query"
              ref={(node) => {
                search = node;
              }}
              autoFocus
              value={query()}
              placeholder={t("Search…", "搜索…")}
              class="text-xs font-mono text-foreground"
              style={{ height: CELL_HEIGHT }}
              submitBehavior="submit"
              onCompositionChange={({ composing: active }) => composing.set(active)}
              onChange={({ value }) => {
                query.set(value);
                selected.set(0);
              }}
              onSubmit={enter}
            />
            <If when={!rows().length}>
              <Text class="text-xs font-mono text-muted-foreground">
                {t("No matches", "没有匹配项")}
              </Text>
            </If>
          </If>
          <Each of={shown()}>
            {(row, i) => (
              <Button
                focusable={false}
                selected={index() === start() + i()}
                onPress={() => pick(row())}
                {...listRow()}
              >
                <Text style={{ flex: 1, lineHeight: CELL_HEIGHT, numberOfLines: 1 }}>
                  {(index() === start() + i() ? "› " : "  ") + row().title}
                </Text>
                <If when={!!row().detail && columns() > 35}>
                  <Text
                    class="text-muted-foreground"
                    style={{ maxWidth: "56%", lineHeight: CELL_HEIGHT, numberOfLines: 1 }}
                  >
                    {row().detail}
                  </Text>
                </If>
              </Button>
            )}
          </Each>
          <Text class="text-xs font-mono text-muted-foreground" style={{ numberOfLines: 1 }}>{`${rows().length ? index() + 1 : 0}/${rows().length}  ↑↓  ` + (searching() ? t("Enter fill · Esc cancel", "Enter 填入 · Esc 取消") : t("Tab complete · Enter select", "Tab 补全 · Enter 选择"))}</Text>
        </View>
      </If>
      <If when={store.transcript().queue.length > 0 && !menuOpen()}>
        <View style={{ flexDirection: "row", gap: CELL_WIDTH }}>
          <Text class="text-xs font-mono text-muted-foreground" style={{ flex: 1 }}>{`${t("Queued", "排队")} · ${store.transcript().queue.length}`}</Text>
          <Button focusable={false} onPress={clearQueue}><Text class="text-xs font-mono text-foreground">{t("Clear", "清空")}</Text></Button>
        </View>
        <Each
          of={store
            .transcript()
            .queue.filter((item, i, list) => item.id === dock() || i >= list.length - 3)}
        >
          {(item) => (
            <Button
              focusable={false}
              selected={dock() === item().id}
              onPress={() => retract(item().id)}
            >
              <Text class="text-xs font-mono text-foreground" style={{ numberOfLines: 1 }}>
                {(dock() === item().id ? "› " : "· ") + item().text}
              </Text>
            </Button>
          )}
        </Each>
      </If>
      <ImageStrip store={store} columns={frameColumns} focus={focus} readOnly={readOnly() || composing()} onPreview={props.onPreview}
        showText={text => { apply(replaceSelection(draft(), text)); focus(); }} />
      <If when={!!store.quotedText()}>
        <View style={{ flexDirection: "row", gap: CELL_WIDTH }}>
          <Text class="text-xs font-mono text-muted-foreground" style={{ flex: 1, numberOfLines: 1 }}>{"> " + store.quotedText()}</Text>
          <Button focusable={false} onPress={() => store.quotedText.set(null)}><Text class="text-xs font-mono text-foreground">×</Text></Button>
        </View>
      </If>
      <If when={!!block()}>
        <Button focusable={false} testID="tui-paste-fold" onPress={toggleFold} onMouseEnter={() => peek.set(true)} onMouseLeave={() => peek.set(false)}>
          <Text class="text-xs font-mono text-foreground" style={{ numberOfLines: 1 }}>{chip()}</Text>
          <If when={peek()}><Text class="text-xs font-mono text-muted-foreground" style={{ numberOfLines: 5 }}>{foldedText()}</Text></If>
        </Button>
      </If>
      <Text testID="tui-prompt-top" class={edgeClass()} style={line}>{edges().top}</Text>
      <If when={props.expanded()}>
        <View style={{ flexDirection: "row", paddingHorizontal: CELL_WIDTH, justifyContent: "space-between" }}>
          <Text class={bold} style={line}>{t("✎ Draft editor", "✎ 草稿编辑器")}</Text>
          <Text class={muted} style={line}>{t(`${document().lines} lines · ${store.draft().length} chars`, `${document().lines} 行 · ${store.draft().length} 字`)}</Text>
        </View>
      </If>
      <View testID={props.expanded() ? "tui-prompt-editor" : "tui-prompt-line"}
        style={{ flexDirection: "row", gap: CELL_WIDTH, minHeight: CELL_HEIGHT, flexGrow: props.expanded() ? 1 : 0,
          alignItems: props.expanded() ? "stretch" : "flex-start", paddingHorizontal: props.expanded() ? CELL_WIDTH : 0 }}>
        <If when={!props.expanded()}>
          <Button testID="tui-composer-sessions" focusable={false} accessibilityLabel={t("Sessions", "会话列表")}
            onPress={() => props.onCommandRoute("agentview", "")}><Text class={muted} style={line}>⌸</Text></Button>
          <Button testID="tui-composer-send" focusable={false} accessibilityLabel={sendLabel()} onPress={enter}>
            <Text class={prefix()} style={line}>❯</Text>
          </Button>
          <If when={store.settings().vimMode}>
            <Button focusable={false} onPress={props.onToggleVimNormal}><Text class={bold} style={line}>{normal() ? "NORMAL" : "INSERT"}</Text></Button>
          </If>
        </If>
        <If when={!block() && !props.expanded() && isBigInput(store.draft())}>
          <Button focusable={false} onPress={toggleFold}><Text class={muted} style={line}>▾</Text></Button>
        </If>
        {/* Input forces an accent band in terminals. Editor owns native text,
            selection, wrapping and the physical IME cursor without that band.
            Never remount the editor just because the user expanded it. */}
        <If
          when={terminal}
          else={
            <Input
              testID="tui-composer-input"
              ref={(node) => {
                editor = node;
              }}
              autoFocus
              multiline
              autoCorrect={false}
              autoCapitalize="none"
              class="text-xs font-mono text-foreground"
              accessibilityLabel={inputLabel()}
              readonly={readOnly()}
              style={{
                flex: 1,
                height: props.expanded() ? "100%" : height(),
                lineHeight: CELL_HEIGHT,
                padding: 0,
              }}
              value={visibleText()}
              submitBehavior={props.expanded() ? "newline" : "submit"}
              onFocus={promptFocused}
              onBlur={() => focused.set(false)}
              onCompositionChange={({ composing: active }) => composing.set(active)}
              onContentSizeChange={({ size }) =>
                height.set(Math.min(6 * CELL_HEIGHT, Math.max(CELL_HEIGHT, size.height)))
              }
              onSelectionChange={(range) => cursor.observe(draft(), range)}
              onChange={change}
              pasteBehavior="report"
              pasteMaxSize={IMAGE_LIMIT}
              onPaste={clipboard.paste}
              onSubmit={enter}
            />
          }
        >
          <Editor
            testID="tui-composer-input"
            ref={attach}
            autoFocus
            softWrap
            accessibilityLabel={inputLabel()}
            defaultValue={visibleText()}
            readOnly={readOnly()}
            lineNumbers={props.expanded()}
            activeLine={false}
            folding={false}
            autoClose={false}
            autoIndent={false}
            highlighting={false}
            indentGuides={false}
            cursorSurroundingLines={0}
            scrollBeyondLastLine={false}
            lineHeight={CELL_HEIGHT}
            minRows={props.expanded() ? null : 1}
            maxRows={props.expanded() ? null : 6}
            style={{ flex: 1, minWidth: CELL_WIDTH, minHeight: CELL_HEIGHT }}
            styles={{ content: { padding: 0 } }}
            onFocus={promptFocused}
            onBlur={() => focused.set(false)}
            onCompositionChange={({ composing: active }) => composing.set(active)}
            onChange={(event) => {
              nativeText = event.value;
              change(event);
            }}
            onSelectionChange={editorMoved}
            pasteBehavior="report"
            onPaste={clipboard.paste}
          />
        </If>
        <If when={!readOnly() && !composing()}>{tools.render()}</If>
        <If when={!props.expanded()}>
          <If when={running() && hasText() && !menuOpen()}>
            <Button
              testID="tui-composer-mode"
              focusable={false}
              onPress={cycleMode}
              tooltip={<Tip label={t("Change send mode", "切换发送模式")} />}
            >
              <Text class={muted} style={line}>
                {sendLabel()}
              </Text>
            </Button>
          </If>
          <Button testID="tui-composer-expand" focusable={false} accessibilityLabel={t("Expand editor", "展开编辑器")} onPress={props.onToggleExpand}>
            <Text class={muted} style={line}>⛶</Text>
          </Button>
        </If>
      </View>
      <If when={props.expanded()}>
        <View style={{ flexDirection: "row", gap: CELL_WIDTH, paddingHorizontal: CELL_WIDTH }}>
          <If when={store.settings().vimMode}>
            <Button focusable={false} onPress={props.onToggleVimNormal}><Text class={bold} style={line}>{normal() ? "NORMAL" : "INSERT"}</Text></Button>
          </If>
          <Text class={muted} style={{ ...line, flex: 1 }}>{t(`Ln ${at().line + 1}, Col ${at().column + 1}`, `行 ${at().line + 1}，列 ${at().column + 1}`)}</Text>
          <Text class={muted} style={line}>{editorHint()}</Text>
        </View>
        <View style={{ flexDirection: "row", gap: CELL_WIDTH, paddingHorizontal: CELL_WIDTH }}>
          <Button testID="tui-composer-send" focusable={false} onPress={enter}><Text class={bold} style={line}>{`⏎ ${sendLabel()}`}</Text></Button>
          <Button testID="tui-composer-expand" focusable={false} onPress={props.onToggleExpand}><Text class={muted} style={line}>{t("Collapse", "收起")}</Text></Button>
          <If when={running()}>
            <Button focusable={false} onPress={cycleMode}><Text class={muted} style={line}>{t("Mode", "模式")}</Text></Button>
            <Button testID="tui-composer-stop" focusable={false} onPress={stop}><Text class={muted} style={line}>{t("Stop", "停止")}</Text></Button>
          </If>
        </View>
      </If>
      <Text testID="tui-prompt-bottom" class={edgeClass()} style={line}>{edges().bottom}</Text>
    </View>
  );
}
