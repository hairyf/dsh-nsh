import { batch, cleanup, computed, List, signal, Text, View } from "nsh";
import { Composer } from "../chat/composer";
import { ModelSelector } from "../../layout/chrome";
import { Palette } from "../palette";
import { Button, colors, Icon } from "../../../../components/gallery-ui";
import type { OverlayKind, RpcResult, TranscriptState } from "../../../../shared/domain-types";
import { SidePluginPrompt, useSidePlugin } from "./side-plugin";
import { ChatMessage } from "../chat/message-row";
import { deriveRows } from "../chat/chat-rows";
import { note, type DetailData } from "./parts";

export function SideTab(p: { initialQuestion?: string; model: DetailData; title: (value: string) => void; revealMain: () => void }) {
  const { store, t } = p.model;
  const parent = store.activeSessionId();
  const thread = signal<string | null>(null), draft = signal(p.initialQuestion ?? ""), quotedText = signal<string | null>(null);
  const transcript = signal<TranscriptState>({ ...store.transcript(), sessionId: "", running: false,
    items: [], turns: [], queue: [], questions: [], approvals: [], artifacts: [], turnError: undefined });
  const sending = signal(false), error = signal(""), waiting = signal("");
  const picked = signal("");
  const initialModel = store.currentModel();
  const currentModel = () => store.models().find(m => store.modelKey(m) === picked()) ?? initialModel;
  let applied = "", requestId = "", deadline = 0, before = 0;
  const plugin = useSidePlugin(store);
  const setupNeeded = () => !thread() && !["ready", "unknown"].includes(plugin.phase());
  const rows = computed(() => thread() ? deriveRows(transcript(), store.settings()) : []);
  let disposed = false, reading = false, generation = 0, startSeq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = (threadId: string) => void store.requestAsync("btw/close", { sessionId: parent, threadId }).catch(() => {});
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
    const id = thread();
    if (id && !sending() && !reading) release(id);
  });
  const schedule = (delay: number) => {
    clearTimeout(timer);
    if (!disposed) timer = setTimeout(() => void refresh(), delay);
  };
  function accept(value: TranscriptState) {
    if (value.sessionId !== thread()) throw new Error("sidechat/session-mismatch");
    // Inherited source events are context, not new messages in this tab.
    const items = value.items.filter(m => m.seq >= startSeq || (m.streaming && m.seq === 0))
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
    if (waiting() || value.running || value.queue.some(q => !q.failed) || value.approvals.length || value.questions.length) schedule(350);
  }
  async function refresh() {
    const id = thread(), version = generation;
    if (!id || disposed || reading || sending()) return;
    reading = true;
    try {
      const state = await store.requestAsync<TranscriptState>("sessions/get", { sessionId: id });
      if (!disposed && version === generation) accept(state);
    } catch (e) {
      if (!disposed && version === generation) error.set(String(e));
    } finally {
      reading = false;
      if (disposed && !sending()) release(id);
    }
  }
  // Message actions and permission cards must target the child, not the main composer.
  const overlay = signal<OverlayKind>(null);
  const child = { ...store, transcript, activeSessionId: thread, draft, quotedText, sending, currentModel, overlay,
    refreshActiveTranscript: () => { schedule(0); return transcript(); } };
  async function send(value: string) {
    const text = value.trim();
    if (waiting() || setupNeeded() || !text || sending() || transcript().running || disposed) return;
    if (!parent || parent !== store.activeSessionId()) return error.set(t("请先在主对话中发一条消息。", "Start the main conversation first."));
    const quote = quotedText();
    const question = quote ? "> " + quote.replaceAll("\n", "\n> ") + "\n\n" + text : text;
    const model = currentModel();
    const key = picked();
    const selection = key && key !== applied && model ? {provider:model.provider,model:model.id} : undefined;
    before = transcript().cursor;
    generation++;
    sending.set(true);
    error.set("");
    try {
      const result = await store.requestAsync<RpcResult<"btw/ask">>("btw/ask", { sessionId: parent, threadId: thread() ?? undefined, question, selection });
      if (disposed) { release(result.threadId); return; }
      if (result.threadId === parent || (thread() && result.threadId !== thread())) throw new Error("sidechat/invalid-thread");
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
        if (!thread() && /sidechat|unknown endpoint|plugin --profile/i.test(message) && /not-found|unknown endpoint|unsupported|plugin --profile|no-endpoint|404/i.test(message)) {
          plugin.phase.set(store.runtime().safeMode || !store.runtime().connected ? "unavailable" : "missing");
          if (store.runtime().connected) {
            await plugin.check(true);
            if (plugin.phase() === "ready") plugin.phase.set("restart");
          }
        } else if (/btw\/unsupported/.test(message)) error.set(t("请使用已连接的 DSH 主会话发起旁问。", "Start a side question from a connected DSH session."));
        else error.set(message);
      }
      else if (thread()) release(thread()!);
    } finally { sending.set(false); }
  }
  const stop = async () => {
    const sessionId = thread();
    if (!sessionId || sessionId === parent) return;
    try { await store.requestAsync("sessions/cancel", { sessionId }); schedule(50); }
    catch (e) { error.set(String(e)); }
  };
  return <View style={{ flex: 1, minHeight: 0 }}>
    <If when={rows().length} else={
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 12, padding: 22 }}>
        <Icon name="chat" size={24} tint={colors.muted} />
        <If when={setupNeeded()} else={
          <Text style={{ ...note(), textAlign: "center", fontSize: 14 }}>{t("在这里提问，不打断主对话", "Ask a side question without interrupting the main conversation")}</Text>
        }><SidePluginPrompt model={p.model} state={plugin} /></If>
      </View>
    }>
      <List each={rows()} keyExtractor={item => item.key} estimatedItemSize={110} initialScrollAtEnd
        maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 40 }} style={{ flex: 1 }} contentStyle={{ paddingVertical: 12 }}>
        {item => <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <ChatMessage row={item} store={child} compact />
          <If when={item().kind === "assistant" && !transcript().running}>
            <View style={{ alignSelf: "flex-start" }}><Button variant="ghost" size="small" label={t("引用到主对话", "Quote in main chat")} onPress={() => {
              const msg = item();
              if (msg.kind !== "assistant" || !msg.item.text || parent !== store.activeSessionId()) return;
              store.quotedText.update(previous => [previous, msg.item.text].filter(Boolean).join("\n\n"));
              p.revealMain();
            }} /></View>
          </If>
        </View>}
      </List>
    </If>
    <View style={{ paddingHorizontal: 12, gap: 7 }}>
      <If when={sending() || waiting()}>
        <Text style={{ ...note(), numberOfLines: 2 }}>{sending() ? t("正在发送旁问…", "Sending…") : t("等待确认：", "Awaiting confirmation: ") + waiting()}</Text>
      </If>
      <If when={error() || transcript().turnError}>
        <Text style={{ ...note(), color: colors.danger, userSelect: "text" }}>{error() || transcript().turnError}</Text>
        <If when={thread()}><Button variant="ghost" size="small" label={t("刷新旁问", "Refresh side chat")} onPress={() => void refresh()} /></If>
      </If>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <ModelSelector store={child} dock />
      </View>
    </View>
    <Composer store={child} compact onOpenPage={() => {}} side={{
      send: value => void send(value), stop: () => void stop(), blocked: () => setupNeeded() || !!waiting(),
    }} />
    <If when={overlay() === "model"}>
      <Palette store={child} close={() => overlay.set(null)} pickModel={id => picked.set(id)} />
    </If>
  </View>;
}
