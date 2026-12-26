import { batch, cleanup, effect, signal, Text, View } from "nsh";
import { Composer } from "../chat/composer";
import { MessageList } from "../chat/message-list";
import { Palette } from "../../ui/palette";
import { Button, colors, Icon } from "../../../components/gallery-ui";
import type { OverlayKind, RpcResult, TranscriptState } from "../../../shared/domain-types";
import type { Delivery } from "../../../shared/sessions";
import { SidePluginPrompt, useSidePlugin } from "./side-plugin";
import { note, type DetailData } from "../workspace/parts";

export function SideTab(p: { agent?: {parentSessionId:string;childSessionId:string}; agentTitle?:string; active?:boolean; initialQuestion?: string; model: DetailData; title: (value: string) => void; revealMain: () => void }) {
  const { store, t } = p.model;
  const parent = store.activeSessionId();
  const agent = p.agent;
  const thread = signal<string | null>(agent?.childSessionId ?? null);
  const loaded = signal(!agent);
  const draft = signal(p.initialQuestion ?? "");
  const quotedText = signal<string | null>(null);
  const sendMode = signal<Delivery>("steer");
  const transcript = signal<TranscriptState>({
    ...store.transcript(),
    sessionId: agent?.childSessionId ?? "",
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

  const release = (threadId: string) => void store.requestAsync(agent ? 'subagents/close' : 'btw/close', agent ?? { sessionId: parent, threadId }).catch(() => {});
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

  function accept(value: TranscriptState) {
    if (value.sessionId !== thread()) throw new Error("sidechat/session-mismatch");
    loaded.set(true);
    // Inherited source events are context, not new messages in this tab.
    const items = value.items
      .filter(m => m.seq >= startSeq || (m.streaming && m.seq === 0))
      .map(m => ({ ...m, forkAtSeq: null }));
    transcript.set({ ...value, items, turns: value.turns.filter(turn => turn.startSeq >= startSeq) });
    const queued = value.queue.find(q => requestId ? q.requestId === requestId : q.text === waiting());
    const echoed = items.some(m => m.role === "user" && (requestId && m.requestId === requestId || m.seq > before && m.text.trim() === waiting()));
    if (echoed || value.turnError || queued?.failed) waiting.set("");
    if (queued?.failed) return error.set(t("旁问发送失败，请重试。", "Side question failed. Please retry."));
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
    if (!id || disposed || reading || sending()) return;
    reading = true;
    try {
      const state = await store.requestAsync<TranscriptState>(agent ? 'subagents/get' : 'sessions/get', agent ?? { sessionId: id });
      if (!disposed && version === generation) accept(state);
    } catch (e) {
      if (!disposed && version === generation) error.set(String(e));
    } finally {
      reading = false;
      if (disposed && !sending()) release(id);
      else if (agent && !disposed && p.active && version !== generation && !sending()) schedule(200);
    }
  }

  function applyChildModel(key: string, effort?: string) {
    const model = store.models().find(m => store.modelKey(m) === key);
    if (!model || sending() || (effort!==undefined && !model.efforts.includes(effort))) return;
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
    }).catch(e=>error.set(String(e))).finally(()=>sending.set(false));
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
          .then(() => schedule(0), e => error.set(String(e)));
      } else {
        transcript.update(prev => ({ ...prev, permission: arg }));
      }
      return true;
    }
    if (cmd === "/plan") {
      const active = arg === "on" || (arg !== "off" && !transcript().planMode);
      if (sid) {
        void store.requestAsync("sessions/setPlanMode", { sessionId: sid, active })
          .then(() => schedule(0), e => error.set(String(e)));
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
        .then(res => { if (res.text) store.showNotice(cmd, res.text, "success"); schedule(0); }, e => error.set(String(e)));
      return true;
    }
    return false;
  }

  // Message actions, permission cards and composer dock target the child, never the main session.
  const child = {
    ...store,
    transcript,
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
    if (!loaded() || waiting() || setupNeeded() || !text || sending() || disposed) return;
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
      if (disposed) { release(result.threadId); return; }
      if (result.threadId === parent || (thread() && result.threadId !== thread())) {
        throw new Error("sidechat/invalid-thread");
      }
      startSeq = result.startSeq;
      if (selection) applied = key;
      requestId = result.requestId ?? "";
      deadline = Date.now() + 30000;
      waiting.set(question);
      batch(() => {
        if (!thread()) p.title(text.split("\n")[0].slice(0, 64));
        thread.set(result.threadId);
        accept(result.transcript);
        if (draft().trim() === text) draft.set("");
        if (quote === quotedText()) quotedText.set(null);
      });
      schedule(250);
    } catch (e) {
      if (!disposed) {
        const message = e instanceof Error ? e.message : String(e);
        waiting.set("");
        error.set(message || t("旁问发送失败", "Side question failed"));
        if (
          !thread() &&
          /sidechat|unknown endpoint|plugin --profile/i.test(message) &&
          /not-found|unknown endpoint|unsupported|plugin --profile|no-endpoint|404/i.test(message)
        ) {
          plugin.phase.set(store.runtime().safeMode || !store.runtime().connected ? "unavailable" : "missing");
          if (store.runtime().connected) {
            await plugin.check(true);
            if (plugin.phase() === "ready") plugin.phase.set("restart");
          }
        } else if (/btw\/unsupported/.test(message)) {
          error.set(t("请使用已连接的 DSH 主会话发起旁问。", "Start a side question from a connected DSH session."));
        } else {
          error.set(message);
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
    if (!sessionId || sessionId === parent) return;
    try {
      await store.requestAsync("sessions/cancel", { sessionId });
      schedule(50);
    } catch (e) {
      error.set(String(e));
    }
  };

  const quoteToMain = (text: string) => {
    if (!text || parent !== store.activeSessionId()) return;
    store.quotedText.update(previous => [previous, text].filter(Boolean).join("\n\n"));
    p.revealMain();
  };

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <MessageList
        store={child}
        compact
        empty={
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 12, padding: 22 }}>
            <Icon name="chat" size={24} tint={colors.muted} />
            <If when={setupNeeded()} else={
              <Text style={{ ...note(), textAlign: "center", fontSize: 14 }}>
                {agent ? loaded() ? p.agentTitle : t('正在加载对话…','Loading conversation…') : t("在这里提问，不打断主对话", "Ask a side question without interrupting the main conversation")}
              </Text>
            }>
              <SidePluginPrompt model={p.model} state={plugin} />
            </If>
          </View>
        }
        extraSelectionActions={getText => [
          { label: t("引用到主对话", "Quote in main chat"), onSelect: () => quoteToMain(getText()) },
        ]}
        renderRowExtra={item => (
          <If when={item().kind === "assistant" && !transcript().running}>
            <View style={{ alignSelf: "flex-start" }}>
              <Button
                variant="ghost"
                size="small"
                label={t("引用到主对话", "Quote in main chat")}
                onPress={() => {
                  const msg = item();
                  if (msg.kind !== "assistant" || !msg.item.text) return;
                  quoteToMain(msg.item.text);
                }}
              />
            </View>
          </If>
        )}
      />
      <If when={sending() || waiting() || error()}>
        <View style={{ paddingHorizontal: 12, paddingTop: 4, gap: 6 }}>
          <If when={sending() || waiting()}>
            <Text style={{ ...note(), numberOfLines: 2 }}>
              {sending() ? t("正在发送…", "Sending…") : t("等待确认：", "Awaiting confirmation: ") + waiting()}
            </Text>
          </If>
          <If when={error()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ ...note(), color: colors.danger, userSelect: "text", flex: 1 }}>{error()}</Text>
              <If when={thread()}>
                <Button variant="ghost" size="small" label={t("刷新", "Refresh")} onPress={() => void refresh()} />
              </If>
            </View>
          </If>
        </View>
      </If>
      <Composer
        store={child}
        compact
        onOpenPage={() => {}}
        side={{
          send: value => void send(value),
          stop: () => void stop(),
          agentTitle:p.agentTitle,
          blocked: () => !loaded() || setupNeeded() || !!waiting(),
        }}
      />
      <If when={!!overlay()}>
        <Palette store={child} close={() => overlay.set(null)} pickModel={id => applyChildModel(id)} />
      </If>
    </View>
  );
}
