import { startTuiBuiltins } from "../../registry/tui";
import { panelCommandSlot } from "../../inject/panels";
import { ConfigImport } from "../../components/native/config-import";
import { HostedShare } from "../../components/native/hosted-share";
import { WorkspaceImport } from "../../components/native/workspace-import";
import { Button, Toast } from "nsh/base";
import { batch, computed, effect, keymap, linkedSignal, Scroll, signal, Text, View } from "nsh";
import { TerminalPane } from "../../components/terminal";
import type { DshStore } from "../../shared/app-store";
import type { DraftImage } from "../../shared/prompt-images";
import type { AccountView, ProfileResult } from "../../shared/contracts/account";
import { SHORTCUT_SPECS, shortcutKeys } from "../../shared/keymap-config";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import type { TuiPanelId, TuiScene } from "../types/navigation";
import { localized } from "../utils/locale";
import { checkTuiUpdate } from "../utils/update";
import { quitTui } from "../utils/quit";
import { LaunchpadScreen } from "../pages/launchpad";
import { startupScene } from "../pages/launchpad-model";
import { createSidePanel, SplitSidePanel } from "./split-side-panel";
import { canSplit } from "../side-panel/dimensions";
import { TuiChatScreen } from "../pages/chat";
import { TuiComposer } from "../ui/composer";
import { imageInspectorOpen } from "../prompt/image-inspector";
import { copyText, JobsScene, RecapPanel, SubagentDashboard, TuiOverlayHost, type Recap } from "../ui/overlays";
import { assistantText } from "../messages/transcript-model";
import { TuiStatusLine } from "../ui/status-line";
import { requestKey } from "../ui/question-model";
import { SessionSupervisorScene, SessionTreeScene, TrajectoryScene, TuiManagementScene } from "../pages/management";

const scenes = new Map<string, TuiScene>([
  ["agentview", "supervisor"], ["tree", "tree"],
  ["settings", "settings"], ["setup", "onboarding"], ["terminal", "terminal"],
  ["schedule", "schedules"], ["schedules", "schedules"], ["remote", "devices"],
  ["devices", "devices"], ["connect", "devices"], ["provider", "providers"],
  ["mcp", "mcp"], ["plugin", "plugins"], ["plugins", "plugins"], ["chat", "chat"],
]);
const panelCommands = new Map<string, TuiPanelId>([
  ["todo", "todo"], ["goal", "todo"], ["timeline", "timeline"],
  ["context", "info"], ["info", "info"],
]);

export function Shell(props: {store:DshStore}) {
  const store=props.store;
  startTuiBuiltins(store);
  store.management.observe(store,()=>store.runtime().connected ? "plugins" : null);
  const sessionFlag = () => linkedSignal((): boolean => { store.activeSessionId(); return false; });
  const scene = signal<TuiScene>(store.activeSessionId() ? "chat" : startupScene(store.settings(), store.skipLaunchpad));
  let initialCaret: number | undefined;
  // Chat.tsx: jobsPanelOpen and subagentDashboardOpen replace the conversation,
  // not the active session or the persisted split setting.
  const fullscreen = signal<"jobs" | "agents" | null>(null);
  const recap = linkedSignal((): Recap | null => { store.activeSessionId(); return null; });
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const trail: TuiScene[] = [];
  const columns = signal(100);
  const rows = signal(32);
  const expanded = sessionFlag();
  const vimNormal = sessionFlag();
  const todoFolded = signal(false);
  const questionId = computed(() => {
    const current = store.transcript().questions[0];
    return current && requestKey(current);
  });
  const questionFolded = linkedSignal((): boolean => { store.activeSessionId(); questionId(); return false; });
  const toggleQuestionFold = () => questionFolded.update(v => !v);
  const showAll = sessionFlag();
  const toggleShowAll = () => showAll.update((v) => !v);
  const toggleTodo = () => todoFolded.update((v) => !v);
  const toggleEditor = () => expanded.update((v) => !v);
  const pending = computed(
    () => store.transcript().questions.length > 0 || store.transcript().approvals.length > 0,
  );
  const chatEnabled = () =>
    scene() === "chat" &&
    !fullscreen() &&
    !recap() &&
    !pending() &&
    store.overlay() === null &&
    !imageInspectorOpen(store);
  let promptKey: (key: string) => boolean = () => false;
  const fullOverlay = () =>
    ["config-import", "hosted-share", "workspace-import"].includes(store.overlay() ?? "");
  function closeShare() {
    store.overlay.set(null);
    if (chatEnabled()) { if (panel.focused()) panel.focusPanel(); else focusPrompt(); }
  }
  let focusPrompt: () => void = () => {};
  let page: (direction: -1 | 1) => void = () => {};
  let end: () => void = () => {};
  const panel = createSidePanel(store, columns, expanded, chatEnabled, () => focusPrompt());
  effect(() => {
    if (pending() || expanded() || scene() !== "chat") panel.closeFile();
  });
  const splitAvailable = () => store.settings().sidePanel.splitEnabled && !expanded() && canSplit(columns());

  function previewDraft(file: DraftImage) {
    if (!file.name || pending() || store.overlay() || !store.draftImages().includes(file)) return;
    expanded.set(false);
    navigate("chat");
    panel.openFile(file.name, { name: file.name, mediaType: file.mediaType, data: file.data }, file);
  }

  function navigate(next: TuiScene) {
    if (scene() === next) return;
    if (next === "chat" || next === "launchpad") trail.length = 0;
    else trail.push(scene());
    if (next === "terminal") store.ensureTerminal();
    batch(() => {
      recap.set(null);
      store.overlay.set(null);
      scene.set(next);
    });
  }
  function back() {
    store.overlay.set(null);
    const fallback = store.activeSessionId()
      ? "chat"
      : startupScene(store.settings(), store.skipLaunchpad);
    scene.set(trail.pop() ?? fallback);
  }
  function resume(id: string) {
    if (store.activeSessionId() !== id) store.selectSession(id);
    if (store.activeSessionId() === id) navigate("chat");
  }
  function resumeLatest(silent = false) {
    const latest = store.sessions().filter(s => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (latest) resume(latest.id);
    else if (!silent) store.showNotice("/continue", localized(store.settings().lang, "No session to resume", "暂无可继续的会话"));
  }
  function openPanel(id: TuiPanelId) {
    navigate("chat");
    panel.openPanel(id);
  }
  // Chat.tsx: openPanelFullscreen deliberately bypasses the split-aware routes.
  function openPanelFullscreen(id: "jobs" | "agents" | "trace" | "workspace") {
    panel.focusChat();
    if (id === "trace") navigate("trajectory");
    else if (id === "workspace") navigate("supervisor");
    else fullscreen.set(id);
  }
  // openJobsPanel / openSubagentDashboard / openScene / /home: only a split
  // already on screen takes the action. A collapsed wide window is fullscreen.
  function openView(id: "jobs" | "agents" | "trace" | "workspace") {
    if (scene() === "chat" && panel.split()) openPanel(id);
    else openPanelFullscreen(id);
  }
  function panelCommand(raw: string) {
    const arg = raw.trim().toLowerCase();
    if (!arg && splitAvailable()) { store.overlay.set("panel"); return; }
    if (panel.command(arg)) { navigate("chat"); return; }
    const target = !arg || arg === "focus" || arg === "zoom" ? panel.activePanel() : arg;
    if (target === "jobs" || target === "agents") openPanelFullscreen(target);
    else store.showNotice("/panel", localized(store.settings().lang,
      "Sidebar needs fullscreen and ≥93 content columns; this panel has no fullscreen form",
      "侧栏需要全屏且内容区 ≥93 列；该面板没有整屏形态"));
  }
  // channel/copy-reply.ts: parseCopyCount and assistantReplies. Rust supplies
  // unfolded rows, so use the same narration stripping as the visible list.
  function copyReply(raw: string) {
    const arg = raw.trim() || "1";
    const n = Number(arg);
    const warn = (en: string, zh: string) => store.showNotice("/copy", t(en, zh), "warning");
    if (!/^[0-9]+$/.test(arg) || !Number.isSafeInteger(n) || n < 1) {
      warn("Usage: /copy [N] (N = Nth-latest reply, default 1; e.g. /copy 2)", "用法：/copy [N]（N = 倒数第 N 条回复，默认 1；如 /copy 2）");
      return;
    }
    const session = store.transcript();
    const replies: { text: string; streaming: boolean; narration: boolean }[] = [];
    let current: typeof replies[number] | undefined;
    for (const row of session.items) {
      if (row.role === "user") {
        if (current) replies.push(current);
        current = undefined;
      } else if (row.role === "assistant") {
        const text = assistantText(row);
        const narration = /^\s*⏵/.test(text);
        if (row.streaming || (text.trim() && (!narration || !current || current.narration))) current = { text, streaming: row.streaming, narration };
      }
    }
    if (session.running) replies.push({ text: "", streaming: true, narration: false });
    else if (current) replies.push(current);
    const target = replies[replies.length - n];
    if (!replies.length) warn("No assistant reply to copy", "没有可复制的助手回复");
    else if (!target) warn(`Only ${replies.length} ${replies.length === 1 ? "reply" : "replies"} available`, `只有 ${replies.length} 条可复制的回复`);
    else if (target.streaming) warn("The reply is still streaming; copy after it finishes", "回复仍在生成，完成后再复制");
    else copyText(store, target.text);
  }
  // Chat.tsx pushLocal is UI-only. Use the existing notice area rather than
  // appending synthetic assistant/tool events to the Rust transcript.
  function report(cmd: "agents" | "status" | "cost" | "config") {
    const s = store.transcript(), m = s.metrics;
    const lines: string[] = [];
    if (cmd === "config") {
      const rt = store.runtime(), cfg = store.settings();
      lines.push(
        `${t("Profile", "配置")}   ${rt.profile}`,
        `${t("DSH URL", "DSH 地址")}   ${rt.dshUrl ?? "—"}`,
        `${t("Runtime", "运行时")}   ${[rt.phase, rt.dshVersion].filter(Boolean).join(" · ") || "—"}`,
        `${t("Language", "语言")}   ${cfg.lang}`,
        `${t("Theme", "主题")}   ${cfg.colorScheme}`,
        `${t("Permission", "默认权限")}   ${cfg.defaultPermission}`,
        `${t("Model", "默认模型")}   ${cfg.defaultModel || "—"}${cfg.defaultEffort ? ` · ${cfg.defaultEffort}` : ""}`,
        `${t("Vim mode", "Vim 模式")}   ${cfg.vimMode ? t("on", "开") : t("off", "关")}`,
        `${t("Minimal", "极简模式")}   ${cfg.minimal ? t("on", "开") : t("off", "关")}`,
      );
    } else if (cmd === "agents") {
      // local-actions.listSubagents lists direct children, not nested spawns.
      for (const child of s.subagents.filter(a => !a.parentId || a.parentId === s.sessionId)) {
        const activity = child.status === "running" ? t("running", "运行中") : t("status unknown", "状态未知");
        lines.push(`${child.role} ${activity} · ${child.id.slice(0, 8)}`);
      }
      if (!lines.length) lines.push(t("No subagents in the current session", "当前会话暂无子代理"));
    } else {
      if (cmd === "status") lines.push(
        `${t("Model", "模型")}   ${s.model}${s.effort ? ` · ${s.effort} effort` : ""}`,
        `${t("Status", "状态")}   ${s.running ? t("working", "工作中") : t("idle", "空闲")}`,
        `${t("Session", "会话")}   ${s.sessionId}`,
        `${t("Directory", "目录")}   ${s.cwd ?? ""}${store.gitStatus().branch ? ` · ${store.gitStatus().branch}` : ""}`);
      lines.push(t(`Session total: ${m.inputTokens} input · ${m.cacheReadTokens} cache read · ${m.outputTokens} output`, `会话累计：输入 ${m.inputTokens} · 缓存读取 ${m.cacheReadTokens} · 输出 ${m.outputTokens}`));
      if (cmd === "status" && s.title) lines.push(`${t("Title", "标题")}   ${s.title}`);
      if (cmd === "cost") lines.push(m.costCny != null && m.costUsd != null
        ? `$${m.costUsd.toFixed(4)} · ¥${m.costCny.toFixed(4)}`
        : t("Cost unavailable", "暂无费用数据"));
    }
    store.showNotice(`/${cmd}`, lines.join("\n"));
  }
  function route(cmd: string, arg = "") {
    const target = scenes.get(cmd);
    const tab = panelCommands.get(cmd);
    const slot = panelCommandSlot(store, cmd);
    if (cmd === "panel") panelCommand(arg);
    else if (cmd === "update") void checkTuiUpdate(store);
    else if (cmd === "exit") quitTui();
    else if (cmd === "bg") navigate("supervisor");
    else if (cmd === "jobs") openView("jobs");
    else if (cmd === "agents" || cmd === "status" || cmd === "cost" || cmd === "config") report(cmd);
    else if (cmd === "login") {
      const acct = store.call<AccountView>("account/getState", {});
      if (acct?.status === "credential-stored") {
        const prof = store.call<ProfileResult>("account/getProfile", {
          locale: store.settings().lang,
          timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
        });
        const who = prof?.status === "ready" ? (prof.value.name || prof.value.contact) : null;
        store.showNotice("/login", who ? `${t("Signed in", "已登录")} · ${who}` : t("Signed in", "已登录"));
      } else {
        navigate("onboarding");
      }
    }
    else if (cmd === "terminal-setup") {
      store.showNotice("/terminal-setup", [
        t("Shift+Enter / Ctrl+Shift+E  multiline editor", "Shift+Enter / Ctrl+Shift+E  多行编辑"),
        t("Ctrl+B  toggle side panel", "Ctrl+B  切换侧栏"),
        t("Ctrl+O  expand transcript", "Ctrl+O  展开记录"),
        t("Ctrl+C / Ctrl+D ×2  exit", "Ctrl+C / Ctrl+D 连按两次  退出"),
      ].join("\n"));
    }
    else if (cmd === "copy") copyReply(arg);
    else if (cmd === "recap") {
      const sessionId = store.activeSessionId();
      if (!sessionId || !store.transcript().items.length) store.showNotice("/recap", t("No session activity to recap yet", "会话还没有可总结的活动"));
      else {
        const result = store.call<Recap>("sessions/recap", { sessionId });
        if (result) { navigate("chat"); recap.set(result); }
      }
    }
    else if (cmd === "trace" || cmd === "trajectory") openView("trace");
    else if (cmd === "resume" || cmd === "home") openView("workspace");
    else if ((cmd === "plugin" || cmd === "plugins") && !arg.trim() && splitAvailable()) openPanel("plugins");
    else if (target) navigate(target);
    else if (slot) {
      expanded.set(false);
      panelCommand(slot.id);
      if (arg.trim()) panel.slots().get(slot.id)?.submit(arg.trim(), splitAvailable());
    }
    else if (tab) panelCommand(tab);
    else if (cmd === "continue") resumeLatest();
    else if (cmd === "features") store.overlay.set("help");
    else if (cmd === "model" || cmd === "effort" || cmd === "preset" || cmd === "permission" ||
      cmd === "help" || cmd === "workspace" || cmd === "tips" || cmd === "skills") store.overlay.set(cmd);
    else store.showNotice(`/${cmd}`, localized(store.settings().lang, "Unknown command", "未知命令"), "warning");
  }

  // Only the visible seat owns keys. A modal Escape must not also stop a turn.
  effect(() => {
    const overlay = store.overlay();
    const current = scene();
    const keys = store.settings().shortcuts;
    if (panel.pending() || imageInspectorOpen(store)) return;
    if (fullscreen() || (recap() && !pending()) || (overlay !== null && !(overlay === "model" && current === "chat" && !pending()))) return;
    if (current === "terminal") return keymap.bind("escape", back);
    if (current !== "chat" && current !== "launchpad") return;
    const bindings: Record<string, () => void> = {};
    const put = (id: string, fallback: string, run: () => void) => {
      const spec = SHORTCUT_SPECS.find(entry => entry.id === id);
      const chords = spec ? shortcutKeys(spec, keys) : [fallback];
      for (const key of chords) {
        // Keep other dashboard shortcuts even when the editor owns Ctrl+A.
        if (id === "dashboard" && key === "ctrl+a" && store.draft() && !panel.focused()) continue;
        // Ctrl+Q is reserved by native Windows/Linux hosts.
        bindings[key.toLowerCase() === "ctrl+q" ? "alt+q" : key] ??= run;
      }
    };
    // Chat.tsx useInput / useSidePanel.handleKey: the model picker yields only
    // the two panel globals; plain panel keys never reach the prompt.
    if (current === "chat" && !pending()) {
      if (splitAvailable()) put("sidePanel", "ctrl+b", panel.toggleSmart);
      if (panel.split()) put("sidePanelZoom", "alt+z", panel.toggleZoom);
    }
    if (overlay === "model") return keymap.bind(bindings, { when: "always", overFocused: true });
    if (current === "chat" && pending()) {
      bindings.pageup = () => page(-1);
      bindings.pagedown = () => page(1);
      if (!store.transcript().approvals.length && store.transcript().questions.length) {
        put("questionFold", "ctrl+k", toggleQuestionFold);
        if (questionFolded()) {
          bindings.end = bindings.enter = () => end();
          bindings.escape = bindings["ctrl+c"] = toggleQuestionFold;
        }
      }
    } else if (current === "chat" && expanded()) {
      put("expandEditor", "ctrl+shift+e", toggleEditor);
      bindings.escape = () => { promptKey("escape"); };
    } else {
      if (current === "chat" && !panel.editing()) {
        put("trajectory", "ctrl+t", () => openView("trace"));
        put("dashboard", "ctrl+a", () => openView("agents"));
        put("todoFold", "alt+q", toggleTodo);
        put("transcript", "ctrl+o", () => store.verboseTranscript.update(v => !v));
        put("showAll", "ctrl+e", toggleShowAll);
      }
      if (current === "chat" && panel.focused()) bindings.escape = () => panel.escape();
      else {
        put("help", "mod+/", () => store.overlay.set("help"));
        put("settings", "mod+,", () => navigate("settings"));
        put("newChat", "mod+n", () => { store.newDraft(store.transcript().cwd ?? undefined); navigate("chat"); });
        if (current === "launchpad") put("continue", "alt+r", () => resumeLatest(true));
        else {
          if (!store.transcript().items.length) put("contextPanel", "ctrl+p", () => openPanel("info"));
          put("expandEditor", "ctrl+shift+e", toggleEditor);
          bindings.pageup = () => page(-1);
          bindings.pagedown = () => page(1);
          bindings.escape = () => { promptKey("escape"); };
        }
      }
    }
    return keymap.bind(bindings, { when: "always", overFocused: true });
  });
  return (
    <View testID="tui-root" class="flex-1 bg-background overflow-hidden" onLayout={({ bounds }) => {
      columns.set(Math.max(1, Math.floor(bounds.size.width / CELL_WIDTH)));
      rows.set(Math.max(1, Math.floor(bounds.size.height / CELL_HEIGHT)));
    }}>
      <If when={fullscreen() === "jobs"}><JobsScene store={store} rows={rows} onClose={() => fullscreen.set(null)} /></If>
      <If when={fullscreen() === "agents"}><SubagentDashboard store={store} rows={rows} columns={columns} onClose={() => fullscreen.set(null)} /></If>
      <If when={!fullscreen() && scene() === "launchpad"}>
        <LaunchpadScreen store={store} onScene={navigate} onCommandRoute={route} onPreview={previewDraft}
          onContinueDraft={at => { initialCaret = at; navigate("chat"); }} />
      </If>
      <If when={!fullscreen() && scene() === "chat"}>
        <View class="flex-1 flex-row overflow-hidden">
          {/* NSH draws a hover band over every pressable ancestor. Observe
              primary releases to restore focus without tinting the pane. */}
          <View testID="tui-chat-pane" class="flex-1 overflow-hidden" focusable={false} onFocusIn={panel.focusChat}
            style={panel.chatColumns() ? undefined : { display: "none" }}
            onMouseUp={event => {
              if (event.button !== "left") return;
              if (panel.focused()) panel.focusChat(); else if (chatEnabled()) focusPrompt();
            }}>
            <If when={!expanded() || pending()}>
              <TuiChatScreen store={store} panelOpen={panel.split} activePanel={panel.activePanel} onOpenPlan={() => panelCommand("timeline")} todoFolded={todoFolded} questionFolded={questionFolded}
                onOpenFile={(name, request) => { if (chatEnabled()) panel.openFile(name, request); }} onToggleQuestionFold={toggleQuestionFold}
                onTogglePanel={panel.toggleOpen} onToggleTodoFold={toggleTodo} onScene={next => next === "trajectory" ? openView("trace") : navigate(next)}
                showAll={showAll} onToggleShowAll={toggleShowAll} registerPage={fn => { page = fn; }}
                registerEnd={fn => { end = fn; }} />
            </If>
            <If when={recap() && !pending() && !store.overlay() && !imageInspectorOpen(store)}>
              <RecapPanel store={store} rows={rows} recap={recap} onClose={() => { recap.set(null); focusPrompt(); }} />
            </If>
            <If when={!pending()}>
              <TuiComposer store={store} expanded={expanded} vimNormal={vimNormal} onToggleExpand={toggleEditor} onPreview={previewDraft}
                takeInitialCaret={() => { const at = initialCaret; initialCaret = undefined; return at; }}
                onToggleVimNormal={() => vimNormal.update(v => !v)} onCommandRoute={route}
                enabled={() => chatEnabled() && !panel.focused()} registerPromptKey={fn => { promptKey = fn; }}
                registerPromptFocus={fn => { focusPrompt = fn; }} />
            </If>
            <If when={!expanded()}>
              <TuiStatusLine store={store} onOpenOverlay={kind => store.overlay.set(kind)} onOpenTrace={() => openView("trace")} />
            </If>
          </View>
          <If when={panel.split()}>
            <SplitSidePanel store={store} controller={panel} onOpenTrajectory={() => openPanelFullscreen("trace")}
              onExpand={openPanelFullscreen} onScene={navigate} />
          </If>
        </View>
      </If>
      <If when={scene() === "supervisor"}>
        <SessionSupervisorScene store={store} columns={columns} rows={rows} onSelect={resume} onBack={back} onNew={() => navigate("chat")} />
      </If>
      <If when={scene() === "tree"}>
        <SessionTreeScene store={store} columns={columns} rows={rows} onSelect={resume} onBack={back} />
      </If>
      <If when={scene() === "trajectory"}>
        <TrajectoryScene store={store} columns={columns} rows={rows} onBack={back} />
      </If>
      <If when={scene() === "terminal"}>
        <TerminalPane store={store} />
      </If>
      <If when={!["chat", "launchpad", "supervisor", "tree", "trajectory", "terminal"].includes(scene())}>
        <TuiManagementScene store={store} scene={scene} onBack={back} />
      </If>
      <If when={scene() !== "launchpad" && store.notice() !== null}>
        <Toast testID="tui-notice" class="px-2 bg-muted" accessibilityLabel={store.notice()?.title} onDismissRequest={() => store.notice.set(null)}>
          <Button onPress={() => store.notice.set(null)}>
            <Scroll style={{ maxHeight: Math.max(3, Math.floor(rows() / 3)) * CELL_HEIGHT }}>
              <Text class="font-mono text-xs text-foreground">{`${store.notice()?.title}  ${store.notice()?.detail}`}</Text>
            </Scroll>
          </Button>
        </Toast>
      </If>
      <If when={fullOverlay()}>
        <View class="absolute inset-0 border border-foreground bg-background px-2">
          <If when={store.overlay() === "workspace-import"}>
            <WorkspaceImport store={store} onClose={closeShare} />
          </If>
          <If when={store.overlay() === "hosted-share"}>
            <HostedShare store={store} onClose={closeShare} />
          </If>
          <If when={store.overlay() === "config-import"}>
            <Scroll class="flex-1">
              <ConfigImport store={store} onClose={closeShare} />
            </Scroll>
          </If>
        </View>
      </If>
      <If when={store.overlay() !== null && !fullOverlay()}>
        <TuiOverlayHost store={store} rows={rows} onScene={navigate} onSelectPanel={openPanel} activePanel={panel.activePanel}
          onClose={closeShare} />
      </If>
    </View>
  );
}
