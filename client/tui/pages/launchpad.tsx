import { appInfo, cleanup, computed, effect, keymap, platform, signal, Text, View, windowSize, type InputRef } from "nsh";
import { listRow } from "../../components/gallery-ui/look/surface";
import { Button, Editor, type EditorRef, type EditorSelection, Input } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { SHORTCUT_SPECS, shortcutKeys } from "../../shared/keymap-config";
import { matchSlashCommands, resolveSlashCommand } from "../../shared/slash-commands";
import { CELL_HEIGHT, CELL_WIDTH, LAUNCHPAD_FIRST_RUN, LAUNCHPAD_TIPS } from "../config";
import { caret, erase, type Range } from "../prompt/editor";
import { ImageStrip, promptPaste } from "../prompt/images";
import { imageInspectorOpen } from "../prompt/image-inspector";
import { choiceWheel } from "../ui/choice-wheel";
import { IMAGE_LIMIT, type DraftImage } from "../../shared/prompt-images";
import { promptDocument } from "../status/prompt";
import type { TuiScene } from "../types/navigation";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { modelTitle, workspacePathLabel } from "../utils/labels";
import { startupProgress } from "../../shared/startup-detail";
import { quitTui } from "../utils/quit";
import { Wordmark } from "./welcome";
import { copyText } from "../ui/overlays";
import {
  ACTION_GAP, actionRightEdge, cardColumns, cardEdges, collapseToSingleLine, commandWindow, fitActions, fitParamParts,
  launchpadActions, launchpadRing, PARAM_SEPARATOR, resolveLaunchpadLayout,
} from "./launchpad-model";

const terminal = platform.idiom === "terminal";
const pasteSpec = SHORTCUT_SPECS.find(spec => spec.id === "paste")!;
const line = { height: CELL_HEIGHT, lineHeight: CELL_HEIGHT, numberOfLines: 1, flexShrink: 0 };

export function LaunchpadScreen(props: {
  store: DshStore;
  onScene: (scene: TuiScene) => void;
  onContinueDraft?: (caret: number) => void;
  onPreview: (file: DraftImage) => void;
  onCommandRoute: (cmd: string, arg: string) => void;
}) {
  const store = props.store;
  const blocked = () => !!store.overlay() || imageInspectorOpen(store);
  const draft = store.draft;
  const lang = () => store.settings().lang;
  const label = (en: string, zh: string) => localized(lang(), en, zh);
  const columns = () => Math.floor(windowSize().width / CELL_WIDTH);
  const rows = () => Math.floor(windowSize().height / CELL_HEIGHT);
  const card = () => cardColumns(columns());
  const version = appInfo().version;
  const cwd = computed(() => {
    const path = store.transcript().cwd || store.workspaces()[0]?.path;
    if (!path) return "";
    const name = workspacePathLabel(path, store.workspaces(), lang());
    const branch = store.workspaces().find(item => item.path === path)?.gitBranch || (store.gitStatus().isRepo && store.gitStatus().branch);
    return branch ? name + ":" + branch : name;
  });
  const params = computed(() => {
    const settings = store.settings();
    const active = store.activeSessionId() ? store.transcript() : null;
    const model = active?.model || settings.defaultModel;
    const effort = active?.effort || settings.defaultEffort;
    const preset = active?.preset || settings.defaultPreset;
    return fitParamParts(
      [
        { command: "model", label: modelTitle(model, store.currentModel()) },
        { command: "effort", label: store.choiceName("effort", effort) },
        { command: "preset", label: store.choiceName("preset", preset) },
        {
          command: "permission",
          label: store.choiceName("permission", active?.permission || settings.defaultPermission),
        },
      ].filter((part) => part.label),
      card() - 2,
    );
  });
  const pasteNotice = signal("");
  let exitPending = false;
  const notice = computed(() => {
    const current = store.notice();
    return pasteNotice() || (current ? [current.title, current.detail].filter(Boolean).join("  ") : "");
  });
  const spinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const spinFrame = signal(0);
  const installing = () => store.starting() && !!store.runtime().installation;
  const runtimeLoading = computed(() => {
    const phase = store.runtime().phase;
    return store.starting() || phase === "detecting" || phase === "downloading" || phase === "starting";
  });
  effect(() => {
    if (!runtimeLoading()) return;
    const timer = setInterval(() => spinFrame.update(v => (v + 1) % spinnerFrames.length), 80);
    return () => clearInterval(timer);
  });
  const runtimeStatus = computed(() => {
    const rt = store.runtime();
    if (runtimeLoading()) {
      const spin = spinnerFrames[spinFrame()];
      const progress = startupProgress(store.progress(), (zh, en) => label(en, zh), rt.phase);
      const source = installing() ? label("Alt+M Sources · ", "Alt+M 下载源 · ") : "";
      return `${spin} ${source}${progress}`;
    }
    if (rt.phase === "error") return `! ${label("DSH failed · click to retry", "DSH 启动失败 · 点击重试")}`;
    return "";
  });
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  function warn(message: string, duration = 4000, confirmExit = false) {
    exitPending = confirmExit;
    clearTimeout(noticeTimer);
    pasteNotice.set(message);
    noticeTimer = setTimeout(() => { exitPending = false; pasteNotice.set(""); }, duration);
  }
  function clearNotice() {
    exitPending = false;
    if (pasteNotice()) { clearTimeout(noticeTimer); pasteNotice.set(""); }
    else store.notice.set(null);
  }
  const layout = computed(() => resolveLaunchpadLayout(columns(), rows() - (store.draftImages().length ? 6 : 0), params().length > 0, !!notice(), store.settings().minimal));
  const recent = computed(() => store.sessions().filter(s => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0]);
  const actions = computed(() => {
    if (!layout().showActions) return [];
    const jobs = store.transcript().jobs.some(job => job.status === "running" || job.status === "stopping");
    return fitActions(launchpadActions(lang(), recent()?.title, jobs), columns());
  });

  const firstRun = () => !store.settings().onboardingDone;
  const tipIndex = signal(0);
  const rotateTip = () => tipIndex.update(index => (index + 1) % LAUNCHPAD_TIPS.length);
  const tip = computed(() => {
    if (firstRun()) return label(...LAUNCHPAD_FIRST_RUN);
    const [en, zh] = LAUNCHPAD_TIPS[tipIndex()];
    return label(en, zh);
  });
  const tipTarget = () => notice() ? "notice" : layout().showTip && !firstRun() ? "tips" : "";
  effect(() => {
    if (tipTarget() !== "tips" || store.overlay()) return;
    tipIndex(); // Manual rotation restarts the full interval.
    const timer = setTimeout(rotateTip, 10_000);
    return () => clearTimeout(timer);
  });

  let input: InputRef | undefined;
  let editor: EditorRef | undefined;
  // A batched paste or rapid typing can advance the native editor several
  // edits before JS sees the first change. Never replay that stale value.
  let nativeText = draft();
  effect(() => {
    const next = draft();
    if (!editor || next === nativeText) return;
    nativeText = next;
    editor.setValue(next);
  });
  let selection: Range = caret(draft().length);
  const placeholder = () => label("Say something, or type / for commands…", "说点什么，或输入 / 看命令…");
  const document = computed(() => promptDocument(draft()));
  function moveCaret(at: number) {
    selection = caret(at);
    if (editor) editor.setSelections([document().selection(selection)]);
    else input?.setSelection(at);
  }
  function attach(ref: EditorRef) {
    editor = ref;
    if (draft()) moveCaret(draft().length);
  }
  function editorMoved({ selections }: { selections: EditorSelection[] }) {
    const primary = selections[selections.length - 1];
    if (!primary) return;
    if (selections.length > 1) editor?.setSelections([primary]);
    selection = document().range(primary);
  }
  const focus = signal("");
  const composing = signal(false);
  const selected = signal(0);
  const dismissed = signal("");
  const contributions = computed(() => store.slashContributions());
  const matches = computed(() => !store.overlay() && !focus() && !composing() && /^\/\S*$/.test(draft()) && draft() !== dismissed()
    ? matchSlashCommands(draft(), lang(), contributions()) : []);
  const selectedIndex = () => Math.max(0, Math.min(selected(), matches().length - 1));
  const scrollMenu = choiceWheel(selectedIndex, () => matches().length, selected.set);
  const candidates = computed(() => commandWindow(matches(), selectedIndex(), card(),
    Math.min(5, Math.max(1, Math.floor((rows() - 7) / 2) - 3)), lang(), draft()));
  const edges = computed(() => cardEdges(card()));
  const border = () => focus() || store.overlay() ? "font-mono text-xs text-muted-foreground" : "font-mono text-xs text-foreground";
  const ring = computed(() => launchpadRing(params(), actions(), tipTarget(), !!cwd()));
  // Pointer and keyboard share one highlight. A late pointer-leave must not
  // clear a different target reached by Tab, or activate a hidden chip.
  const active = (id: string) => focus() === id;
  function leave(id: string) {
    if (active(id)) focus.set("");
  }
  function focusInput() {
    if (blocked()) return;
    focus.set("");
    (editor ?? input)?.focus();
  }
  effect(() => {
    if (focus() && !ring().includes(focus())) focus.set("");
  });
  let covered = false;
  let pasteRevision = 0;
  effect(() => {
    if (blocked()) {
      covered = true;
      pasteRevision++;
      if (exitPending) clearNotice();
    } else if (covered) {
      covered = false;
      (editor ?? input)?.focus();
    }
  });
  function edit(value: string) {
    pasteRevision++;
    if (exitPending) clearNotice();
    selected.set(0);
    dismissed.set("");
    focus.set("");
    draft.set(value);
  }
  function activate(id: string) {
    if (blocked()) return;
    if (id === "tips") return rotateTip();
    if (id === "notice") return clearNotice();
    store.executeSlashCommand(`/${id}`, props.onCommandRoute);
  }
  function submit(value: string, fromInput = false) {
    if (blocked() || composing() || clipboard.busy()) return;
    if (fromInput && focus() && ring().includes(focus())) return activate(focus());
    // A mouse pick names the exact row even if the keyboard selection moved.
    const chosen = fromInput && value === draft() && matches()[selectedIndex()];
    if (chosen && resolveSlashCommand(value, contributions())?.name !== chosen.name) {
      const completed = "/" + chosen.name + " ";
      edit(completed);
      moveCaret(completed.length);
      return;
    }
    const text = chosen ? `/${chosen.name}` : value.trim();
    const command = text.startsWith("/") ? resolveSlashCommand(text.split(/\s/, 1)[0], contributions()) : undefined;
    if (store.draftImages().length) {
      if (store.submit(text, undefined, true)) props.onScene("chat");
      else if (!store.notice()) warn(label("Could not send. Your draft is still here.", "发送失败，已保留附件与草稿。"));
    } else if (!text) {
      edit("");
      props.onScene("chat");
    } else if (command && command.source !== "skill") {
      focusInput();
      if (store.sendPrompt(text, undefined, props.onCommandRoute)) {
        pasteRevision++;
        selected.set(0);
        dismissed.set("");
      }
    } else if (store.sendPrompt(text)) {
      props.onScene("chat");
    } else if (!store.notice()) {
      if (store.starting()) warn(label("DSH is still starting — press Enter to send once it is ready", "DSH 还在启动——就绪后按 Enter 发送"), 2500);
      else warn(store.runtime().lastError || label("Could not send. Your draft is still here.", "发送失败，草稿已保留。"));
    }
  }
  function navigate(step: number) {
    const count = matches().length;
    if (count) selected.set((selectedIndex() + step + count) % count);
    else {
      const entries = ring();
      const index = Math.max(0, entries.indexOf(focus()));
      focus.set(entries[(index + step + entries.length) % entries.length]);
      (editor ?? input)?.focus();
    }
  }
  function continueDraft(text: string) {
    const value = draft();
    const { start, end } = selection;
    draft.set(value.slice(0, start) + text + value.slice(end));
    if (props.onContinueDraft) props.onContinueDraft(start + text.length);
    else props.onScene("chat");
  }
  function newline() {
    if (!focus()) continueDraft("\n");
  }
  function deleteTo(target: "start" | "word") {
    const next = erase({ text: draft(), selection, block: null }, target);
    edit(next.text);
    moveCaret(next.selection.start);
  }
  function pasteText(text: string) {
    const clean = collapseToSingleLine(text);
    if (!clean) return warn(label("Clipboard is empty", "剪贴板为空"));
    focusInput();
    if (editor) editor.insert(clean);
    else input?.insertText(clean);
  }
  const clipboard = promptPaste(
    store,
    () => !blocked() && !composing(),
    pasteText,
    () => pasteRevision,
  );
  effect(() => {
    if (!store.draftImages().length) return;
    focus.set("");
    if (exitPending) clearNotice();
  });
  cleanup(() => clearTimeout(noticeTimer));
  // Keep native text editing and the caret while navigating the visible targets.
  // Unbind completely while an overlay is active so it owns its keyboard.
  const hasDraft = computed(() => !!draft());
  effect(() => {
    if (blocked() || composing()) return;
    const keys: Record<string, () => void> = {
      up: () => navigate(-1), down: () => navigate(1),
      tab: () => {
        const item = matches()[selectedIndex()];
        if (!item) return navigate(1);
        const value = `/${item.name} `;
        edit(value);
        moveCaret(value.length);
      },
      "shift+tab": () => { if (!matches().length) navigate(-1); },
      "shift+enter": newline, "alt+enter": newline,
      "mod+w": () => deleteTo("word"), "alt+backspace": () => deleteTo("word"),
      "mod+u": () => deleteTo("start"),
      escape: () => {
        if (matches().length) dismissed.set(draft());
        else if (store.draftImages().length) store.removeImage(store.draftImages().length - 1);
        else if (draft()) edit("");
        else activate("home");
      },
    };
    const actions: Record<string, () => void> = {};
    if (terminal) {
      // Override Editor's line insertion and code-editing shortcuts, but do
      // not repeat sends or count a held interrupt chord as two presses.
      actions.enter = actions["mod+enter"] = () => submit(draft(), true);
      actions["ctrl+j"] = newline;
    }
    if (store.draftImages().length)
      actions["alt+delete"] = () => store.removeImage(store.draftImages().length - 1);
    if (hasDraft())
      actions["ctrl+a"] = () => {
        focusInput();
        selection = { start: 0, end: draft().length };
        if (editor) editor.run("selectAll");
        else input?.setSelection(0, selection.end);
      };
    function interrupt() {
      if (store.draftImages().length) { store.removeImage(store.draftImages().length - 1); return; }
      if (!terminal || draft()) { edit(""); return; }
      if (exitPending) return quitTui();
      warn(label("Press Ctrl+C or Ctrl+D again to exit", "再按一次 Ctrl+C 或 Ctrl+D 退出"), 3000, true);
    }
    if (hasDraft() || terminal || store.draftImages().length) {
      actions["ctrl+d"] = interrupt;
      actions["ctrl+c"] = () => {
        const { start, end } = selection;
        if (start !== end && draft()) copyText(store, draft().slice(start, end));
        else interrupt();
      };
    }
    for (const key of shortcutKeys(pasteSpec, store.settings().shortcuts)) if (terminal || key !== "ctrl+v") actions[key] = clipboard.shortcut;
    const releaseKeys = keymap.bind(keys, { when: "always", repeat: true, overFocused: true });
    const releaseActions = keymap.bind(actions, { when: "always", overFocused: true });
    return () => { releaseActions(); releaseKeys(); };
  });

  return (
    <View onFileDrop={clipboard.drop} testID="tui-launchpad" class="bg-background" style={{ flex: 1 }} focusable={false}
      onMouseUp={event => { if (event.button === "left") focusInput(); }}>
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
        <If when={layout().hero}>
          <View style={{ height: CELL_HEIGHT }} />
          <Wordmark store={store} big={() => layout().big} columns={columns} />
          <View style={{ height: layout().heroGap * CELL_HEIGHT }} />
        </If>
        <View style={{ width: card() * CELL_WIDTH }}>
          <ImageStrip store={store} columns={card} focus={focusInput} showText={continueDraft} readOnly={blocked() || composing()} onPreview={props.onPreview} />
          <Text class={border()} style={line}>{edges().top}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", height: CELL_HEIGHT, gap: CELL_WIDTH }}>
            <Text class={border()} style={line}>│</Text>
            <Text class="font-mono text-xs font-bold text-foreground" style={line}>{draft().startsWith("/") ? "⌘" : "❯"}</Text>
            {/* A terminal Input paints a full-width accent band on focus. */}
            <If
              when={terminal}
              else={
                <Input
                  testID="tui-launchpad-input"
                  ref={(node) => {
                    input = node;
                  }}
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={placeholder()}
                  class="font-mono text-xs text-foreground placeholder:text-muted-foreground"
                  style={{ flex: 1, height: CELL_HEIGHT, padding: 0, lineHeight: CELL_HEIGHT }}
                  value={draft()}
                  submitBehavior="submit"
                  readonly={blocked()}
                  onTouchStart={() => focus.set("")}
                  onCompositionChange={(event) => composing.set(event.composing)}
                  onChange={({ value }) => edit(value)}
                  onSelectionChange={(range) => {
                    selection = range;
                  }}
                  pasteBehavior="report"
                  pasteMaxSize={IMAGE_LIMIT}
                  onPaste={clipboard.paste}
                  onSubmit={({ text }) => submit(text, true)}
                />
              }
            >
              <Editor
                testID="tui-launchpad-input"
                ref={attach}
                autoFocus
                placeholder={placeholder()}
                accessibilityLabel={placeholder()}
                defaultValue={draft()}
                readOnly={blocked()}
                lineNumbers={false}
                activeLine={false}
                softWrap={false}
                folding={false}
                autoClose={false}
                autoIndent={false}
                highlighting={false}
                indentGuides={false}
                minRows={1}
                maxRows={1}
                cursorSurroundingLines={0}
                scrollBeyondLastLine={false}
                lineHeight={CELL_HEIGHT}
                style={{ flex: 1, minWidth: CELL_WIDTH, height: CELL_HEIGHT }}
                styles={{ content: { padding: 0 } }}
                onTextPress={() => focus.set("")}
                onCompositionChange={(event) => composing.set(event.composing)}
                onChange={({ value }) => {
                  nativeText = value;
                  edit(value);
                }}
                onSelectionChange={editorMoved}
                pasteBehavior="report"
                onPaste={clipboard.paste}
              />
            </If>
            <Text class={border()} style={line}>│</Text>
          </View>
          <Text class={border()} style={line}>{edges().bottom}</Text>
          <If when={params().length > 0}>
            <View style={{ flexDirection: "row", paddingLeft: 2 * CELL_WIDTH, height: CELL_HEIGHT }}>
              <Each of={params()} key={p => p.command}>
                {(part, i) => (
                  <View style={{ flexDirection: "row" }}>
                    <If when={i() > 0}>
                      <Text class="font-mono text-xs text-muted-foreground">{PARAM_SEPARATOR}</Text>
                    </If>
                    <Button
                      testID={`tui-param-${part().command}`}
                      focusable={false}
                      selected={active(part().command)}
                      tooltip={
                        store.overlay() || !part().full ? undefined : <Text>{part().full}</Text>
                      }
                      onPress={() => activate(part().command)}
                      onMouseEnter={() => focus.set(part().command)}
                      onMouseLeave={() => leave(part().command)}
                    >
                      <Text
                        style={line}
                        class={
                          part().command === "model"
                            ? "font-mono text-xs font-bold text-foreground"
                            : "font-mono text-xs text-muted-foreground"
                        }
                      >
                        {part().label}
                      </Text>
                    </Button>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={candidates().rows.length > 0}>
            <View
              testID="tui-launchpad-commands"
              onWheel={scrollMenu}
              class="bg-background"
              style={{ position: "absolute", bottom: "100%", left: 0, right: 0 }}
            >
              <Text class={border()} style={line}>
                {candidates().top}
              </Text>
              <Each of={candidates().rows} key={(item) => item.name}>
                {(item) => (
                  <Button
                    testID={`tui-launchpad-command-${item().name}`}
                    focusable={false}
                    selected={item().selected}
                    {...listRow()}
                    onPress={() => submit(`/${item().name}`)}
                  >
                    <Text class={border()} style={line}>
                      │
                    </Text>
                    <Text
                      class="font-mono text-xs text-muted-foreground"
                      style={{ ...line, flex: 1 }}
                    >
                      {item().before}
                      <Text
                        class={item().selected ? "font-bold text-foreground" : "text-foreground"}
                      >
                        {item().match}
                      </Text>
                      {item().dim}
                      <Text class={item().selected ? "text-foreground" : "text-muted-foreground"}>
                        {item().description}
                      </Text>
                    </Text>
                    <Text class={border()} style={line}>
                      │
                    </Text>
                  </Button>
                )}
              </Each>
              <If when={candidates().footer}>
                <View style={{ flexDirection: "row", gap: CELL_WIDTH }}>
                  <Text class={border()} style={line}>
                    │
                  </Text>
                  <Text
                    class="font-mono text-xs text-muted-foreground"
                    style={{ ...line, flex: 1 }}
                  >
                    {candidates().footer}
                  </Text>
                  <Text class={border()} style={line}>
                    │
                  </Text>
                </View>
              </If>
              <Text class={border()} style={line}>{candidates().bottom}</Text>
            </View>
          </If>
        </View>
        <If when={actions().length > 0}>
          <View
            style={{
              flexDirection: "row",
              alignSelf: "flex-start",
              justifyContent: "flex-end",
              gap: ACTION_GAP * CELL_WIDTH,
              marginTop: layout().actionGap * CELL_HEIGHT,
              width: actionRightEdge(columns()) * CELL_WIDTH,
            }}
          >
            <Each of={actions()} key={(a) => a.command}>
              {(item) => (
                <Button
                  focusable={false}
                  selected={active(item().command)}
                  testID={`tui-btn-${item().command === "home" ? "sessions" : item().command}`}
                  onPress={() => activate(item().command)}
                  onMouseEnter={() => focus.set(item().command)}
                  onMouseLeave={() => leave(item().command)}
                >
                  <Text style={line}>{` ${item().label} `}</Text>
                </Button>
              )}
            </Each>
          </View>
        </If>
        <If when={layout().showTip}>
          <View style={{ height: layout().tipGap * CELL_HEIGHT }} />
          <Button
            disabled={!tipTarget()}
            selected={active("tips") || active("notice")}
            testID={notice() ? "tui-notice" : "tui-launchpad-tip"}
            focusable={false}
            tooltip={notice() ? <Text>{notice()}</Text> : undefined}
            onPress={() => activate(tipTarget())}
            onMouseEnter={tipTarget() ? () => focus.set(tipTarget()) : undefined}
            onMouseLeave={() => leave(tipTarget())}
          >
            <Text
              class={
                notice()
                  ? "font-mono text-xs text-foreground"
                  : "font-mono text-xs text-muted-foreground"
              }
              style={line}
            >
              {truncateCells(
                notice()
                  ? "● " + notice().replace(/[\r\n]+/g, " ")
                  : label("● Tips: ", "● Tips：") + tip(),
                columns(),
              )}
            </Text>
          </Button>
        </If>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", height: CELL_HEIGHT, gap: CELL_WIDTH, marginTop: layout().footerGap * CELL_HEIGHT }}>
        <If when={cwd()}>
          <Button
            focusable={false}
            testID="tui-launchpad-workspace"
            selected={active("workspace")}
            style={{ flexShrink: 1 }}
            onPress={() => activate("workspace")}
            onMouseEnter={() => focus.set("workspace")}
            onMouseLeave={() => leave("workspace")}
          >
            <Text style={{ numberOfLines: 1, textOverflow: "ellipsis-middle" }}>{cwd()}</Text>
          </Button>
        </If>
        <If when={runtimeStatus()}>
          <Button
            testID="tui-launchpad-runtime"
            disabled={!installing() && store.runtime().phase !== "error"}
            focusable={false}
            style={{ flexShrink: 1, minWidth: 0 }}
            tooltip={
              store.runtime().phase === "error" && store.runtime().lastError ? (
                <Text>{store.runtime().lastError}</Text>
              ) : undefined
            }
            onPress={() =>
              installing() ? store.overlay.set("runtime-source") : store.ensureRuntime()
            }
          >
            <Text
              class={
                store.runtime().phase === "error"
                  ? "font-mono text-xs text-foreground"
                  : "font-mono text-xs text-muted-foreground"
              }
              style={line}
            >
              {runtimeStatus()}
            </Text>
          </Button>
        </If>
        <If when={version}><Text class="font-mono text-xs text-muted-foreground" style={{ ...line, marginLeft: "auto", textOverflow: "ellipsis-middle" }}>{`dsh-nsh v${version}`}</Text></If>
      </View>
    </View>
  );
}
