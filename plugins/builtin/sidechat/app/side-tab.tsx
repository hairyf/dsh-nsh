import { batch, cleanup, effect, signal } from "nsh";
import { SideConversation } from "../../../../client/app/features/workspace/side-conversation";
import type { OverlayKind, RpcResult, TranscriptState } from "../../../../client/shared/domain-types";
import type { Delivery } from "../../../../client/shared/sessions";
import { SidePluginPrompt, useSidePlugin } from "./side-plugin";
import { readSideConversation, sideError } from "../shared/history";
import type { DetailData } from "../../../../client/app/features/workspace/parts";

export function SideTab(p: {
  resourceId?: string;
  bindResource?(id: string): void;
  agent?: { parentSessionId: string; childSessionId: string };
  agentTitle?: string;
  active?: boolean;
  initialQuestion?: string;
  model: DetailData;
  title: (value: string) => void;
  revealMain: () => void;
}) {
  const { store, t } = p.model;
  const parent = store.activeSessionId();
  const agent = p.agent;
  const originalId = agent?.childSessionId ?? p.resourceId;
  const thread = signal<string | null>(originalId ?? null);
  const loaded = signal(!originalId);
  const draft = signal(p.initialQuestion ?? "");
  const quotedText = signal<string | null>(null);
  const sendMode = signal<Delivery>("steer");
  const transcript = signal<TranscriptState>({
    ...store.transcript(),
    sessionId: originalId ?? "",
    running: false,
    items: [],
    turns: [],
    queue: [],
    questions: [],
    approvals: [],
    artifacts: [],
    turnError: undefined,
    planMode: false,
    todos: [],
    goal: { id: null, revision: null, active: false, paused: false, objective: "", phase: "", updatedAt: 0 },
    timeline: { activePlanId: null, planTitle: "", paused: false, progressPercent: 0, tasks: [], reports: [] },
  });
  const sending = signal(false);
  const error = signal("");
  const waiting = signal("");
  const picked = signal("");
  const pickedEffort = signal("");
  const overlay = signal<OverlayKind>(null);
  const initialModel = store.currentModel();
  const currentModel = () => {
    const models=store.models(), id=transcript().model;
    const selected=models.find(m=>store.modelKey(m)===picked());
    if(selected && (!thread()||selected.id===id))return selected;
    if(!id||initialModel?.id===id)return initialModel;
    const matches=models.filter(m=>m.id===id||store.modelKey(m)===id);
    return matches.length===1?matches[0]:undefined;
  };
  let applied = "";
  let requestId = "";
  let deadline = 0;
  let before = 0;
  const plugin = useSidePlugin(store,()=>!agent);
  const setupNeeded = () => !thread() && !["ready", "unknown"].includes(plugin.phase());
  let disposed = false;
  let reading = false;
  let generation = 0;
  let startSeq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const scope = store.deviceScope(),
    pid = store.runtime().dshPid;
  const sameHost = () => store.deviceScope() === scope && store.runtime().dshPid === pid;
  const release = (threadId: string) => {
    if (sameHost())
      void store
        .requestAsync(
          agent ? "subagents/close" : "btw/close",
          agent ?? { sessionId: parent, threadId },
        )
        .catch(() => {});
  };
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
    const id = thread();
    if (id && !sending() && !reading) release(id);
  });

  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!disposed && (!agent || p.active)) timer = setTimeout(() => void refresh(), delay);
  };

  if (agent) effect(()=>{
    if(p.active) schedule(0);
    return ()=>clearTimeout(timer);
  });
  else if (originalId) schedule(0);

  function report(reason: unknown) {
    if (!disposed) store.showNotice(p.agentTitle || t("旁问", "Side chat"), reason instanceof Error ? reason.message : String(reason), "error");
  }
  function accept(value: TranscriptState) {
    if (value.sessionId !== thread()) throw new Error("sidechat/session-mismatch");
    if (!agent && !loaded()) {
      startSeq = value.items[0]?.seq ?? value.cursor + 1;
      if (value.title) p.title(value.title);
    }
    loaded.set(true);
    // Inherited source events are context, not new messages in this tab.
    const items = value.items
      .filter(m => m.seq >= startSeq || (m.streaming && m.seq === 0))
      .map(m => ({ ...m, forkAtSeq: null }));
    transcript.set({ ...value, items, turns: value.turns.filter(turn => turn.startSeq >= startSeq) });
    const queued = value.queue.find(q => requestId ? q.requestId === requestId : q.text === waiting());
    const echoed = items.some(m => m.role === "user" && (requestId && m.requestId === requestId || m.seq > before && m.text.trim() === waiting()));
    if (queued?.failed && waiting()) {
      waiting.set("");
      error.set("");
      return report(t("旁问发送失败，请重试。", "Side question failed. Please retry."));
    }
    if (echoed || value.turnError) waiting.set("");
    if (waiting() && Date.now() >= deadline) {
      waiting.set("");
      return error.set(t("尚未收到旁问确认，请先刷新，避免重复发送。", "No confirmation yet. Refresh before resending."));
    }
    error.set("");
    if (waiting() || value.running || value.queue.some(q => !q.failed) || value.approvals.length || value.questions.length) {
      schedule(350);
    } else if (agent) schedule(1800);
  }

  async function refresh() {
    const id = thread();
    const version = generation;
    if (!id || disposed || reading || sending() || !sameHost()) return;
    reading = true;
    try {
      const current = () => !disposed && version === generation && sameHost();
      const state = agent
        ? await store.requestAsync<TranscriptState>("subagents/get", agent)
        : await readSideConversation(store, id, current);
      if (state && current()) accept(state);
    } catch (e) {
      if (!disposed && version === generation) error.set(String(e));
    } finally {
      reading = false;
      if (disposed && !sending()) release(id);
      else if (agent && !disposed && p.active && version !== generation && !sending()) schedule(200);
    }
  }

  function applyChildModel(key: string, effort?: string) {
    const model = store.models().find((m) => store.modelKey(m) === key);
    if (
      !sameHost() ||
      !model ||
      sending() ||
      (effort !== undefined && !model.efforts.includes(effort))
    )
      return;
    const sid = thread();
    const next=effort ?? (model.efforts.includes(pickedEffort()) ? pickedEffort() : undefined);
    if(!sid){picked.set(key);pickedEffort.set(next??'');return;}
    sending.set(true);
    void store.requestAsync<RpcResult<'sessions/selectModel'>>(agent?'subagents/selectModel':'sessions/selectModel', {
      ...(agent ?? {sessionId:sid}),
      provider: model.provider,
      model: model.id,
      reasoningEffort: next,
    }).then(result => {
      if(disposed || thread()!==sid)return;
      if(result.sessionId!==sid)throw Error('sidechat/session-mismatch');
      applied = `${result.provider}/${result.model}`;
      const accepted=result.reasoningEffort??result.effort??'';
      batch(()=>{
        picked.set(applied);pickedEffort.set(accepted);
        transcript.update(tr=>({...tr,model:result.model,effort:accepted}));
      });
      schedule(0);
    }).catch(report).finally(()=>sending.set(false));
  }

  function executeSlashCommand(line: string): boolean {
    const trimmed = line.trim();
    const space = trimmed.indexOf(" ");
    const cmd = (space >= 0 ? trimmed.slice(0, space) : trimmed).toLowerCase();
    const arg = space >= 0 ? trimmed.slice(space + 1).trim() : "";
    const sid = thread();
    if (cmd === "/permission") {
      if (!arg) { overlay.set("permission"); return true; }
      if (sid) {
        void store.requestAsync("sessions/setPermission", { sessionId: sid, permission: arg })
          .then(() => schedule(0), report);
      } else {
        transcript.update(prev => ({ ...prev, permission: arg }));
      }
      return true;
    }
    if (cmd === "/plan") {
      const active = arg === "on" || (arg !== "off" && !transcript().planMode);
      if (sid) {
        void store.requestAsync("sessions/setPlanMode", { sessionId: sid, active })
          .then(() => schedule(0), report);
      } else {
        transcript.update(prev => ({ ...prev, planMode: active }));
      }
      return true;
    }
    if (cmd === "/effort") {
      if (!arg) { overlay.set("effort"); return true; }
      const model = currentModel();
      if (model) applyChildModel(store.modelKey(model), arg);
      return true;
    }
    if (cmd === "/model") {
      if (!arg) { overlay.set("model"); return true; }
      applyChildModel(arg);
      return true;
    }
    const bare = cmd.replace(/^\//, "");
    if (store.skills().some(s => s.name.toLowerCase() === bare)) {
      void send(trimmed);
      return true;
    }
    if (store.hostCommands().some(c => c.name.toLowerCase() === bare)) {
      if (!sid) { error.set(t("请先在旁问中发一条消息。", "Send a side message first.")); return false; }
      void store.requestAsync<RpcResult<"sessions/executeCommand">>("sessions/executeCommand", { sessionId: sid, line: trimmed })
        .then(res => { if (res.text) store.showNotice(cmd, res.text, "success"); schedule(0); }, report);
      return true;
    }
    return false;
  }

  // Message actions, permission cards and composer dock target the child, never the main session.
  const child = {
    ...store,
    transcript,
    conversation: transcript,
    activeSessionId: thread,
    draft,
    quotedText,
    sending,
    sendMode,
    syncing: signal(false),
    syncError: signal(""),
    currentModel,
    settings:()=>({...store.settings(),defaultEffort:picked()?pickedEffort():transcript().effort}),
    overlay,
    executeSlashCommand,
    refreshActiveTranscript: () => { schedule(0); return transcript(); },
  };

  async function send(value: string) {
    const text = value.trim();
    if (!loaded() || waiting() || setupNeeded() || !text || sending() || disposed || !sameHost())
      return;
    if (text.startsWith("/") && text !== "/") {
      const first = text.split(/\s+/, 1)[0].toLowerCase();
      const bare = first.slice(1);
      if (["/permission", "/plan", "/effort", "/model"].includes(first) || store.hostCommands().some(c => c.name.toLowerCase() === bare)) {
        if (executeSlashCommand(text)) {
          if (draft().trim() === text) draft.set("");
        }
        return;
      }
    }
    if (!parent || parent !== store.activeSessionId()) {
      return error.set(t("请先在主对话中发一条消息。", "Start the main conversation first."));
    }
    const quote = quotedText();
    const question = quote ? "> " + quote.replaceAll("\n", "\n> ") + "\n\n" + text : text;
    const model = currentModel();
    const key = picked();
    const selection = key && key !== applied && model ? { provider: model.provider, model: model.id, reasoningEffort:pickedEffort()||undefined } : undefined;
    before = transcript().cursor;
    generation++;
    sending.set(true);
    error.set("");
    try {
      if (agent) {
        const id=store.call<string>('sessions/requestId');
        if(!id) throw Error(t('无法生成消息编号','Could not create message ID'));
        const state=await store.requestAsync<TranscriptState>('subagents/prompt',{...agent,text:question,requestId:id});
        if(disposed){ release(agent.childSessionId); return; }
        batch(()=>{
          accept(state);
          if(draft().trim()===text) draft.set('');
          if(quote===quotedText()) quotedText.set(null);
        });
        schedule(200);
        return;
      }
      const result = await store.requestAsync<RpcResult<"btw/ask">>("btw/ask", {
        sessionId: parent,
        threadId: thread() ?? undefined,
        question,
        selection,
      });
      if (disposed || !sameHost()) {
        release(result.threadId);
        return;
      }
      if (result.threadId === parent || (thread() && result.threadId !== thread())) {
        throw new Error("sidechat/invalid-thread");
      }
      startSeq = result.startSeq;
      if (selection) applied = key;
      requestId = result.requestId ?? "";
      deadline = Date.now() + 30000;
      waiting.set(question);
      batch(() => {
        if (!thread()) {
          p.bindResource?.(result.threadId);
          p.title(result.transcript.title || text.split("\n")[0].slice(0, 64));
        }
        thread.set(result.threadId);
        accept(result.transcript);
        if (draft().trim() === text) draft.set("");
        if (quote === quotedText()) quotedText.set(null);
      });
      schedule(250);
    } catch (e) {
      if (!disposed) {
        const message = sideError(e, t);
        waiting.set("");
        if (
          !thread() &&
          /sidechat|unknown endpoint|plugin --profile/i.test(message) &&
          /gateway\/(?:[\w-]+-unavailable|not-found|unknown)|unknown endpoint|plugin --profile|no-endpoint|404/i.test(
            message,
          )
        ) {
          report(message);
          plugin.phase.set(store.runtime().safeMode || !store.runtime().connected ? "unavailable" : "missing");
          if (store.runtime().connected) {
            await plugin.check(true);
            if (plugin.phase() === "ready") plugin.phase.set("restart");
          }
        } else if (/btw\/unsupported/.test(message)) {
          error.set(t("请使用已连接的 DSH 主会话发起旁问。", "Start a side question from a connected DSH session."));
        } else {
          report(message || t("旁问发送失败", "Side question failed"));
        }
      } else if (thread()) {
        release(thread()!);
      }
    } finally {
      sending.set(false);
    }
  }

  const stop = async () => {
    const sessionId = thread();
    if (!sessionId || sessionId === parent || !sameHost()) return;
    try {
      await store.requestAsync("sessions/cancel", { sessionId });
      schedule(50);
    } catch (e) {
      report(e);
    }
  };

  const quoteToMain = (text: string) => {
    if (!text || parent !== store.activeSessionId() || !sameHost()) return;
    store.quotedText.update(previous => [previous, text].filter(Boolean).join("\n\n"));
    p.revealMain();
  };

  return (
    <SideConversation
      store={child}
      t={t}
      empty={
        !loaded()
          ? t("正在加载对话…", "Loading conversation…")
          : agent
            ? p.agentTitle
            : t(
                "在这里提问，不打断主对话",
                "Ask a side question without interrupting the main conversation",
              )
      }
      setup={setupNeeded() ? () => <SidePluginPrompt model={p.model} state={plugin} /> : undefined}
      quoteToMain={quoteToMain}
      waiting={waiting}
      error={error}
      refresh={thread() ? refresh : undefined}
      pickModel={applyChildModel}
      embedded={{
        send: value => void send(value),
        stop: () => void stop(),
        testID: "side",
        placeholder: () => p.agentTitle ? t(`给${p.agentTitle}发消息…`, `Message ${p.agentTitle}…`) : t("输入旁问…", "Ask a side question…"),
        blocked: () => !loaded() || setupNeeded() || !!waiting(),
      }}
    />
  );
}
