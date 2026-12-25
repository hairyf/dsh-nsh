import { batch, cleanup, computed, List, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { alpha, Button, colors, Icon, RoundButton, Spinner } from "../../../../components/gallery-ui";
import type { RpcResult, TranscriptState } from "../../../../shared/domain-types";
import { SidePluginPrompt, useSidePlugin } from "./side-plugin";
import { ChatMessage } from "../chat/message-row";
import { deriveRows } from "../chat/chat-rows";
import { note, row, type DetailData } from "./parts";

export function SideTab(p: { model: DetailData; title: (value: string) => void; revealMain: () => void }) {
  const { store, t } = p.model;
  const parent = store.activeSessionId();
  const thread = signal<string | null>(null), draft = signal(""), quotedText = signal<string | null>(null);
  const transcript = signal<TranscriptState>({ ...store.transcript(), sessionId: "", running: false,
    items: [], turns: [], queue: [], questions: [], approvals: [], artifacts: [], turnError: undefined });
  const sending = signal(false), error = signal(""), height = signal(42);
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
    error.set("");
    if (value.running || value.queue.length || value.approvals.length || value.questions.length) schedule(350);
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
  const child = { ...store, transcript, activeSessionId: thread, draft, quotedText,
    refreshActiveTranscript: () => { schedule(0); return transcript(); } };
  async function send() {
    const text = draft().trim();
    if (setupNeeded() || !text || sending() || transcript().running || disposed) return;
    if (!parent || parent !== store.activeSessionId()) return error.set(t("请先在主对话中发一条消息。", "Start the main conversation first."));
    const quote = quotedText();
    const question = quote ? "> " + quote.replaceAll("\n", "\n> ") + "\n\n" + text : text;
    generation++;
    sending.set(true);
    error.set("");
    try {
      const result = await store.requestAsync<RpcResult<"btw/ask">>("btw/ask", { sessionId: parent, threadId: thread() ?? undefined, question });
      if (disposed) { release(result.threadId); return; }
      if (result.threadId === parent || (thread() && result.threadId !== thread())) throw new Error("sidechat/invalid-thread");
      startSeq = result.startSeq;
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
        if (!thread() && /sidechat|unknown endpoint|plugin --profile/i.test(message) && /not-found|unknown endpoint|unsupported|plugin --profile|no-endpoint|404/i.test(message)) {
          plugin.phase.set(store.runtime().safeMode || !store.runtime().connected ? "unavailable" : "missing");
          if (store.runtime().connected) void plugin.check(true);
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
    <View style={{ padding: 12, gap: 7 }}>
      <If when={error() || transcript().turnError}>
        <Text style={{ ...note(), color: colors.danger, userSelect: "text" }}>{error() || transcript().turnError}</Text>
        <If when={thread()}><Button variant="ghost" size="small" label={t("刷新旁问", "Refresh side chat")} onPress={() => void refresh()} /></If>
      </If>
      <View style={{ borderRadius: 18, borderWidth: 1, borderColor: colors.line, backgroundColor: alpha(colors.text,.04), padding: 10, gap: 6 }}>
        <If when={quotedText()}><View style={row}><Text style={{ ...note(), flex: 1, numberOfLines: 2 }}>{quotedText()}</Text>
          <RoundButton icon="close" variant="secondary" size={22} label={t("取消引用", "Remove quote")} onPress={()=>quotedText.set(null)} /></View></If>
        <Input testID="side-composer" multiline value={draft()} placeholder={t("输入旁问…", "Ask a side question…")}
          onContentSizeChange={({size})=>height.set(Math.max(42,Math.min(148,size.height+8)))}
          style={{ height: height(), padding: 4, color: colors.text, fontSize: 14, lineHeight: 21, placeholderColor: colors.muted }}
          submitBehavior={store.settings().hardwareEnterSends ? "submit" : "newline"} onChange={({value})=>draft.set(value)} onSubmit={()=>void send()} />
        <View style={row}>
          <Text style={{ ...note(), flex: 1, numberOfLines: 1 }}>{transcript().model || store.transcript().model}</Text>
          <If when={sending()} else={<If when={transcript().running} else={
            <RoundButton icon="arrow-up" size={30} disabled={setupNeeded() || !draft().trim()} label={t("发送旁问", "Send side question")} onPress={()=>void send()} />
          }><Button size="small" label={t("停止", "Stop")} onPress={()=>void stop()} /></If>}><Spinner size={18} tint={colors.muted} /></If>
        </View>
      </View>
    </View>
  </View>;
}
