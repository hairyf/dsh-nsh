import { batch, cleanup, effect, linkedSignal, signal, Text, View } from "nsh";
import { Menu } from "nsh/base";
import { SideConversation } from "../../../../../client/app/features/workspace/side-conversation";
import { Action, Tool } from "../../../../../client/app/features/sessions/controls";
import { Button, dialogText, dialogTitle, menuItemNote, menuPopup, resizableHandle } from "../../../../../client/components/gallery-ui";
import type { OverlayKind, RpcResult, SessionSummary, TranscriptState } from "../../../../../client/shared/domain-types";
import type { Delivery } from "../../../../../client/shared/sessions";
import { resolveSlashCommand } from "../../../../../client/shared/slash-commands";
import { isForgeRowActive, reviewPanelActive } from "../../shared/components";
import type { Snapshot } from "./model";
import { message, type Panel } from "./remote";

export function conversation() {
  return {
    id: signal<string | null>(null), staged: signal(false), draft: signal(""), quote: signal<string | null>(null), workspace: signal(""),
    provider: signal(""), sendMode: signal<Delivery>("steer"),
    transcript: signal<TranscriptState | null>(null), sending: signal(false), error: signal(""), connecting: signal(false),
    retry: null as { text: string; id: string; mode: Delivery } | null,
  };
}
export type Conversation = ReturnType<typeof conversation>;

// Each review owns a draft and session. Selecting its chat never switches the host's main composer.
export function Chat(props: { remote: Panel; snapshot: Snapshot; state: Conversation; openSession?: (id: string) => void }) {
  const { store, t, call, report } = props.remote;
  const state = props.state;
  const { id, draft, quote, provider, sendMode, transcript, sending, error, connecting } = state;
  const { ref, url } = props.snapshot;
  const name = ref.repository.name;
  const title = () => t("评审 ", "Review ") + name + " #" + ref.number;
  const spaces = store.workspaces;
  const folder = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase();
  const chosen = () => spaces().find(item => item.id === state.workspace()) ?? spaces().find(item => folder(item.path) === name.toLowerCase()) ?? spaces()[0];
  const allowWorktree = () => isForgeRowActive(store, "worktree") && isForgeRowActive(store, "worktree-ui");
  const owner = () => JSON.stringify([store.deviceScope(), store.runtime().dshPid, store.engineReady(),
    reviewPanelActive(store), isForgeRowActive(store, "forge-" + ref.repository.forge)]);
  const scope = owner();
  const reference = () => t(`变更请求 #${ref.number}：`, `Change request #${ref.number}: `) + props.snapshot.title + "\n" + url;
  const loading = signal(false);
  const overlay = signal<OverlayKind>(null);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  cleanup(() => { disposed = true; clearTimeout(timer); });

  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!disposed) timer = setTimeout(() => void refresh(), delay);
  };
  async function refresh() {
    const sessionId = id();
    if (!sessionId || disposed || sending()) return;
    const token = ++generation;
    if (!transcript()) loading.set(true);
    try {
      const next = await store.requestAsync<TranscriptState>("sessions/get", { sessionId });
      if (disposed || token !== generation || next.sessionId !== id()) return;
      transcript.set(next);
      error.set("");
      schedule(next.running ? 500 : 3000);
    } catch (reason) {
      if (!disposed && token === generation) error.set(message(reason));
    } finally { if (token === generation) loading.set(false); }
  }
  async function start(replace = false, workspace = chosen()) {
    if (!workspace || connecting() || sending() || disposed || scope !== owner()) return;
    const previous = id();
    const previousWorkspace = state.workspace();
    ++generation;
    clearTimeout(timer);
    connecting.set(true);
    error.set("");
    try {
      if (!previous || replace) {
        const session = await store.requestAsync<SessionSummary>("sessions/create", {
          title: title(), cwd: workspace.path, workspaceId: workspace.id, permission: store.settings().defaultPermission,
        });
        if (scope !== owner()) return;
        if (!session.id) throw Error(t("对话不可用", "Chat unavailable"));
        if (previous && previous !== session.id) void call("reviewStage", { sessionId: previous, url: null }).catch(report);
        batch(() => {
          state.workspace.set(workspace.id);
          id.set(session.id);
          transcript.set(null);
          state.staged.set(false);
          state.retry = null;
          provider.set("");
          sendMode.set("steer");
          if (replace && workspace.id === previousWorkspace) {
            draft.set("");
            quote.set(null);
          }
          if (!draft() && !quote()) quote.set(reference());
        });
        store.reloadSessions();
      }
      if (disposed || scope !== owner()) return;
      await call("reviewStage", { sessionId: id(), url });
      if (scope === owner()) state.staged.set(true);
    } catch (reason) {
      if (scope === owner()) error.set(message(reason));
    } finally { connecting.set(false); }
  }
  effect(() => {
    if (sending() || connecting() || error() || !chosen()) return;
    if (id() && state.staged()) return schedule(0);
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void start();
    });
    return () => {
      cancelled = true;
    };
  });

  const currentModel = () => {
    const model = transcript()?.model;
    const matches = store.models().filter(entry => (entry.id === model || store.modelKey(entry) === model) && (!provider() || entry.provider === provider()));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const blocked = () => !chosen() || !id() || !state.staged() || connecting() || loading() || !transcript() || !!transcript()?.questions.length || !!transcript()?.approvals.length;
  async function command(action: string, args: Record<string, unknown>) {
    const sessionId = id();
    if (blocked() || !sessionId || sending() || disposed || scope !== owner()) return;
    ++generation;
    clearTimeout(timer);
    sending.set(true);
    try {
      const result = await store.requestAsync<RpcResult<"sessions/executeCommand"> | RpcResult<"sessions/selectModel">>(action, { sessionId, ...args });
      if (scope !== owner() || id() !== sessionId) return;
      if (result && "provider" in result) provider.set(result.provider);
      if (result && "text" in result && result.text) store.showNotice(title(), result.text);
      error.set("");
    } catch (reason) { if (scope === owner()) report(reason); }
    finally { sending.set(false); }
  }
  const pickModel = (key: string, effort?: string) => {
    const entry = store.models().find(item => store.modelKey(item) === key);
    if (!entry || (effort && !entry.efforts.includes(effort))) return false;
    void command("sessions/selectModel", { model: entry.id, provider: entry.provider, reasoningEffort: effort });
    return true;
  };
  function executeSlashCommand(line: string) {
    const [name, ...words] = line.trim().slice(1).split(/\s+/);
    const arg = words.join(" ");
    const choice = resolveSlashCommand(name, store.slashContributions());
    const key = choice?.name ?? name.toLowerCase();
    if (!arg && (key === "model" || key === "effort" || key === "permission" || key === "preset" || key === "skills")) overlay.set(key);
    else if (key === "plan") void command("sessions/setPlanMode", { active: arg === "on" || (arg !== "off" && !transcript()?.planMode) });
    else if (key === "model") return pickModel(arg);
    else if (key === "effort") {
      const model = currentModel();
      return model ? pickModel(store.modelKey(model), arg) : false;
    } else if (key === "permission") void command("sessions/setPermission", { permission: arg });
    else if (key === "preset") void command("sessions/setPreset", { preset: arg });
    else if (choice?.source === "host") void command("sessions/executeCommand", { line });
    else return false;
    return true;
  }

  // Scope the standard conversation's controls, transcript, and pending replies to this review.
  const child = {
    ...store, activeSessionId: id, transcript: linkedSignal(() => transcript()!), draft, quotedText: quote,
    conversation: () => transcript()!,
    overlay, currentModel, sendMode, sending, syncing: loading, syncError: signal(""), executeSlashCommand,
    refreshActiveTranscript: () => { schedule(0); return transcript(); },
  };

  async function send(input: string) {
    if (!input.trim() || sending() || blocked() || scope !== owner()) return;
    if (input.startsWith("/") && executeSlashCommand(input)) {
      if (draft() === input) draft.set("");
      return;
    }
    ++generation;
    clearTimeout(timer);
    const quoted = quote();
    const text = quoted ? "> " + quoted.replaceAll("\n", "\n> ") + "\n\n" + input.trim() : input.trim();
    const mode = sendMode();
    sending.set(true);
    error.set("");
    try {
      const sessionId = id();
      if (state.retry?.text !== text || state.retry.mode !== mode) {
        const requestId = store.request<string>("sessions/requestId");
        if (!requestId) throw Error(t("无法创建发送请求", "Cannot start the request"));
        state.retry = { text, id: requestId, mode };
      }
      const next = await store.requestAsync<TranscriptState>("sessions/prompt", { sessionId, requestId: state.retry.id, text, mode });
      if (next.sessionId !== sessionId || scope !== owner()) return;
      state.retry = null;
      transcript.set(next);
      if (draft() === input) draft.set("");
      if (quote() === quoted) quote.set(null);
      schedule(250);
    } catch (reason) {
      error.set(message(reason));
    } finally { sending.set(false); }
  }
  const prompt = (value: string, checkout = false) => {
    if (sending() || blocked()) return;
    draft.set(value);
    quote.set(reference());
    if (checkout && allowWorktree()) void call("requestWorktree", { sessionId: id() }).catch(report);
  };
  const openMain = () => { const session = id(); if (session) props.openSession?.(session); };
  return <View style={{ flex: 1, minHeight: 0 }}>
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, paddingHorizontal: 20, paddingVertical: 10 }}>
      <View style={{ flexDirection: "row", flex: 1, flexWrap: "wrap", minWidth: 108, gap: 6 }}>
        <Each of={[
          t("评审这个变更请求", "Review this change request"),
          ...(allowWorktree() ? [t("检出并运行相关测试", "Check out and run the related tests")] : []),
          t("解释失败的检查", "Explain the failing checks"),
        ]} key={value => value}>{value => (
          <Button label={value()} variant="secondary" size="small" disabled={blocked() || sending()}
            onPress={() => prompt(value(), value() === t("检出并运行相关测试", "Check out and run the related tests"))} />
        )}</Each>
      </View>
      <View style={{ flexDirection: "row", gap: 4 }}>
        <Button variant="ghost" size="small" label={t("新对话", "New chat")} disabled={sending() || connecting()} onPress={() => void start(true)} />
        <If when={!!props.openSession}><Button variant="ghost" size="small" label={t("在主界面打开", "Open in main view")} onPress={openMain} disabled={!id()} /></If>
      </View>
    </View>
    <View class={resizableHandle.along} />
    <If when={!transcript() && !!error()}>
      <Text style={dialogText()}>{error()}</Text>
      <Button variant="ghost" size="small" label={t("重试", "Retry")} disabled={connecting()} onPress={() => void start()} />
    </If>
    <If when={!chosen()}><Text style={dialogText()}>{t("对话不可用", "Chat unavailable")}</Text></If>
    <If when={!!transcript()}>
      <SideConversation store={child} t={t} pickModel={pickModel} refresh={() => void refresh()}
        beforeComposer={() => <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12 }}>
          <Menu margin={8} placement="top" {...menuPopup({ side: "top" })} trigger={<Tool testID="forge-workspace" name="folder" label={t("工作区", "Workspace")} disabled={sending() || connecting()} />}>
            <Each of={spaces()} key={space => space.id}>{space => (
              <Action label={space().name || space().path} checked={space().id === chosen()?.id}
                onSelect={() => { if (space().id !== chosen()?.id) void start(true, space()); }} />
            )}</Each>
          </Menu>
          <Text style={{ ...menuItemNote(), flex: 1, minWidth: 40, numberOfLines: 1 }}>{chosen()?.name ?? ""}</Text>
        </View>}
        error={error} empty={title()} setup={() => <View style={{ alignItems: "center", gap: 10 }}>
          <Text style={dialogTitle()}>{title()}</Text>
          <If when={folder(chosen()?.path ?? "") !== name.toLowerCase()}>
            <Text style={dialogText()}>{t(`当前工作区不是 ${name} 的检出，Agent 读不到这个变更请求的代码。`, `The workspace is not a checkout of ${name}. The Agent cannot read this change request's code.`)}</Text>
          </If>
        </View>}
        embedded={{ testID: "forge-chat", placeholder: () => title(), send: value => void send(value),
          stop: () => { if (id()) void store.requestAsync("sessions/cancel", { sessionId: id() }).then(() => schedule(100), report); },
          blocked,
        }} />
    </If>
  </View>;
}
