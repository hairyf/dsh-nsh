import { batch, cleanup, computed, effect, signal, untracked } from "nsh";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RpcResult, TranscriptState } from "../../../../client/shared/domain-types";
import { useSidePlugin } from "../shared/setup";
import { readSideConversation, sideError, useSideHistory } from "../shared/history";
import type { SideActivity } from "../shared/rpc";
import { assistantText, cleanText } from "../../../../client/tui/messages/transcript-model";
import { localized } from "../../../../client/tui/utils/locale";

interface Topic { id: string; start: number; state: TranscriptState }
interface Turn { id: string; topic: string; question: string; answer: string }

function topicTurns(topic: Topic) {
  const turns: Turn[] = [];
  for (const item of topic.state.items) {
    if (item.role === "user") {
      turns.push({ id: `${topic.id}:${item.id}`, topic: topic.id, question: cleanText(item.text), answer: "" });
    } else if (item.role === "assistant" && turns.length) {
      const last = turns[turns.length - 1];
      last.answer = [last.answer, assistantText(item)].filter(Boolean).join("\n");
    }
  }
  return turns;
}

// The split controller outlives the mounted panel and its keyboard bindings.
export function createSideChat(store: DshStore, visible: () => boolean) {
  const plugin = useSidePlugin(store, visible);
  const history = useSideHistory(store, visible);
  const draft = signal(""), error = signal(""), sending = signal(false);
  const topics = signal<Topic[]>([]), selected = signal(""), fresh = signal(false);
  const turns = computed(() => topics().flatMap(topicTurns));
  const current = computed(() =>
    selected()
      ? (turns().find((turn) => turn.id === selected()) ??
        turns()
          .filter((turn) => turn.topic === selected())
          .at(-1))
      : turns().at(-1),
  );
  const active = computed(
    () =>
      topics().find((topic) => topic.id === (current()?.topic ?? selected())) ?? topics().at(-1),
  );
  const previous = computed(() =>
    history.sessions().filter((item) => !topics().some((topic) => topic.id === item.id)),
  );
  const setupNeeded = () =>
    (fresh() || !active()) && !["ready", "unknown"].includes(plugin.phase());
  const busy = (s: TranscriptState) =>
    s.running || s.queue.length || s.approvals.length || s.questions.length;
  const running = computed(() => topics().find((topic) => busy(topic.state)));
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const command = signal("");
  let epoch = 0, parent = store.activeSessionId();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scope = store.deviceScope(),
    pid = store.runtime().dshPid;
  const release = (sessionId: string, threadId: string, device = scope, process = pid) => {
    // A late reply belongs to the original host. Never close its ID on a replacement host.
    if (device !== store.deviceScope() || process !== store.runtime().dshPid) return;
    if (threadId && threadId !== sessionId) void store.requestAsync("btw/close", { sessionId, threadId }).catch(() => {});
  };
  function reset() {
    epoch++;
    clearTimeout(timer);
    if (parent) for (const topic of topics()) release(parent, topic.id);
    batch(() => {
      command.set(""); topics.set([]); selected.set(""); fresh.set(false); sending.set(false); error.set(""); draft.set("");
    });
  }
  cleanup(reset);
  effect(() => {
    const id = store.activeSessionId(),
      next = store.deviceScope(),
      nextPid = store.runtime().dshPid;
    if (id !== parent || scope !== next || pid !== nextPid)
      untracked(() => {
        reset();
        parent = id;
        scope = next;
        pid = nextPid;
      });
  });
  function schedule(id: string, delay: number) {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(id), delay);
  }
  function accept(id: string, start: number, value: TranscriptState) {
    if (value.sessionId !== id || id === parent) throw Error("sidechat/session-mismatch");
    const state = { ...value, items: value.items.filter(m => m.seq >= start || (m.streaming && m.seq === 0)),
      turns: value.turns.filter(turn => turn.startSeq >= start) };
    const topic = { id, start, state };
    topics.update(all => all.some(a => a.id === id) ? all.map(a => a.id === id ? topic : a) : [...all, topic]);
    error.set("");
    if (busy(state)) schedule(id, 350);
  }
  async function refresh(id: string) {
    const topic = topics().find((a) => a.id === id),
      owner = parent,
      device = scope,
      process = pid;
    if (!topic || !owner || owner === id || sending()) return;
    const token = ++epoch;
    try {
      const value = await store.requestAsync<TranscriptState>("sessions/get", { sessionId: id });
      if (token === epoch) accept(id, topic.start, value);
    } catch (e) {
      if (token === epoch) error.set(String(e));
    } finally {
      if (owner !== parent || !topics().some((a) => a.id === id))
        release(owner, id, device, process);
    }
  }
  async function reopen(item: SideActivity) {
    const owner = parent,
      device = scope,
      process = pid;
    if (!owner || item.parentSessionId !== owner || sending() || running()) return;
    const token = ++epoch;
    sending.set(true);
    error.set("");
    try {
      const state = await readSideConversation(store, item.id, () => token === epoch);
      if (!state || token !== epoch) return;
      const start = item.startSeq ?? state.items[0]?.seq ?? state.cursor + 1;
      batch(() => {
        accept(item.id, start, state);
        selected.set(
          turns()
            .filter((turn) => turn.topic === item.id)
            .at(-1)?.id ?? item.id,
        );
        fresh.set(false);
      });
    } catch (e) {
      if (token === epoch) error.set(String(e));
    } finally {
      if (token === epoch) sending.set(false);
      if (!topics().some((topic) => topic.id === item.id)) release(owner, item.id, device, process);
    }
  }
  async function submit() {
    const question = draft().trim(),
      owner = parent,
      device = scope,
      process = pid;
    if (!question || setupNeeded() || sending() || running()) return;
    if (!owner || owner !== store.activeSessionId()) return error.set(t("Start the main conversation first.", "请先在主对话中发一条消息。"));
    const threadId = fresh() ? undefined : active()?.id;
    const token = ++epoch;
    clearTimeout(timer);
    sending.set(true);
    error.set("");
    try {
      const result = await store.requestAsync<RpcResult<"btw/ask">>("btw/ask", { sessionId: owner, threadId, question });
      const id = result.threadId;
      if (!id || id === owner || (threadId && id !== threadId))
        throw Error("sidechat/invalid-thread");
      if (token !== epoch || owner !== store.activeSessionId())
        return release(owner, id, device, process);
      batch(() => {
        accept(id, result.startSeq, result.transcript);
        selected.set(
          turns()
            .filter((turn) => turn.topic === id)
            .at(-1)?.id ?? id,
        );
        if (draft().trim() === question) draft.set("");
        fresh.set(false);
      });
      schedule(id, 250);
    } catch (e) {
      if (token !== epoch) {
        if (threadId) release(owner, threadId, device, process);
        return;
      }
      error.set(sideError(e, (zh, en) => t(en, zh)));
      if (!threadId && /sidechat|unknown endpoint/i.test(String(e))) void plugin.check(true);
    } finally {
      if (token === epoch) sending.set(false);
    }
  }
  async function stop() {
    const sessionId = running()?.id;
    if (!sessionId || sessionId === parent) return;
    try {
      await store.requestAsync("sessions/cancel", { sessionId });
      if (running()?.id === sessionId) schedule(sessionId, 50);
    } catch (e) { if (running()?.id === sessionId) error.set(String(e)); }
  }
  effect(() => {
    const text = command();
    if (!text || plugin.phase() === "checking") return;
    command.set("");
    if (draft() === text && visible()) untracked(() => void submit());
  });
  function askFromCommand(text: string, canOpen: boolean) {
    draft.set(text);
    if (canOpen) command.set(text);
  }
  return {
    plugin,
    draft,
    error,
    sending,
    turns,
    current,
    selected,
    active,
    fresh,
    setupNeeded,
    running,
    refresh,
    submit,
    stop,
    askFromCommand,
    history,
    previous,
    reopen,
  };
}
