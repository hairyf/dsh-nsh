import { cleanup, computed, effect, linkedSignal, signal, Storage } from "nsh";
import { ConversationBody } from "../../../../client/app/features/chat/conversation-body";
import type { MessageSource } from "../../../../client/app/features/chat/message-list";
import { approvals, keyOf, type Target } from "../api";
import { chatRows, jumpKey, messageClock, messageJumpTarget, running } from "./conversation-rows";
import { Avatar } from "./avatar";
import { SystemNotice } from "./system-notice";
import type { ChatProps, ConversationProps } from "./contracts";

// A draft stays alive across navigation while an acknowledgement is in flight.
function newDraft(key: string) {
  const text = signal(""), sending = signal(false), saveFailed = signal(false);
  let touched = false, attempt = "", destination = "", writes = Promise.resolve();
  void Storage.getItem(key).then(
    saved => { if (!touched && saved) text.set(saved); },
    () => { if (!touched) saveFailed.set(true); },
  );
  function edit(value: string) {
    touched = true;
    if (text() === value) return;
    attempt = "";
    text.set(value);
    writes = writes.then(() => Storage.setItem(key, value))
      .then(() => { saveFailed.set(false); }, () => { saveFailed.set(true); });
  }
  async function send(api: ChatProps["api"], session: string) {
    if (sending() || !text().trim()) return;
    sending.set(true);
    if (session !== destination) attempt = "";
    destination = session;
    attempt ||= `nsh-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const request = attempt;
    try {
      await api.send(session, text().trim(), request);
      if (attempt === request) edit("");
    } finally {
      sending.set(false);
    }
  }
  return { text, sending, saveFailed, send, edit };
}
const drafts = new Map<string, ReturnType<typeof newDraft>>();

// DS-Bot styles-dsh.js: the fade follows the bottom of the floating title,
// including wrapped goal text. Native mobile headers already occupy their row.
function titleFade(height?: number) {
  if (!height) return undefined;
  const [a, b, c] = height >= 120 ? [40, 24, 10] : height >= 90 ? [38, 22, 8] : [34, 20, 8];
  return {
    height,
    maskImage: `linear-gradient(to bottom, transparent 0%, transparent ${height - a}px, rgba(0,0,0,0.18) ${height - b}px, rgba(0,0,0,0.76) ${height - c}px, black ${height}px, black 100%)`,
  };
}

export function Conversation(p: ConversationProps & { headerHeight?: number }) {
  const { api, t } = p.chat;
  const topOverlay = computed(() => titleFade(p.headerHeight));
  const key = "ds-bot.draft." + JSON.stringify([p.chat.scope, keyOf(p.chat.target)]);
  const draft = drafts.get(key) ?? newDraft(key);
  drafts.set(key, draft);
  const stopping = signal(false);
  const session = () => !p.page ? "" : p.page.sessionId || (p.chat.target.kind === "room"
    ? p.page.roomId ?? p.chat.target.id : p.chat.target.sessionId ?? "");
  const active = () => running(p.chat.team, p.chat.target, p.page);
  const blocked = () => !session() || p.chat.readOnly || p.busy || stopping();
  let disposed = false;
  cleanup(() => { disposed = true; });
  async function send(value: string) {
    if (blocked() || draft.sending() || !value.trim()) return;
    draft.edit(value);
    try {
      await draft.send(api, session());
    } catch (e) {
      if (!disposed) p.chat.report(e);
    } finally {
      if (!disposed) p.refresh();
    }
  }
  async function stop() {
    if (blocked() || draft.sending() || !active()) return;
    stopping.set(true);
    try {
      await api.stop(p.chat.target);
      if (!disposed) p.refresh();
    } catch (e) {
      if (!disposed) p.chat.report(e);
    } finally {
      stopping.set(false);
    }
  }

  const projection = computed(() => chatRows(p.page, t));
  const currentSession = computed(session);
  const navigation = computed(() => p.chat.jump);
  const request = linkedSignal(() => {
    const jump = navigation();
    return jump && messageJumpTarget(jump.sessionId ?? "", jump)
      ? { jump, pages: 0, session: "" } : undefined;
  });
  const reveal = linkedSignal<{ key: string } | undefined>(() => {
    currentSession();
    navigation();
    return undefined;
  });
  effect(() => {
    const walk = request();
    if (!walk || !p.page || p.busy || p.error) return;
    const id = currentSession();
    const stale = !!walk.session && id !== walk.session;
    const found = stale ? undefined : jumpKey(projection().messages, walk.jump, id);
    const more = p.page.cursor != null;
    if (!stale && !found && more && p.historyPaused) return;
    // Schedule navigation outside the reactive computation, and cancel a
    // pending step if the session, target or page changes before that frame.
    const frame = requestAnimationFrame(() => {
      if (found) reveal.set({ key: found });
      if (stale || found || !more || walk.pages >= 20) request.set(undefined);
      else {
        walk.session = id;
        walk.pages++;
        p.earlier();
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  const source: MessageSource = {
    sessionId: session,
    alignment: "top",
    underfill: () => p.page?.cursor != null && !p.busy && !p.error && !p.historyPaused && !request()
      ? p.earlier : undefined,
    rows: () => projection().rows,
    loading: () => !p.page,
    error: () => p.error,
    retry: () => p.refresh(),
    waiting: () => active() && !p.chat.team.questions?.[session()] && !approvals(p.chat.team, p.chat.target, session()).length,
    reveal,
    renderNotice: key => {
      const notice = projection().notices.get(key);
      if (!notice) return;
      return <SystemNotice notice={projection().notices.get(key) ?? notice} t={t} />;
    },
    speaker: row => {
      if (row.kind !== "assistant" || p.chat.target.kind !== "room") return;
      const item = projection().messages.get(row.key);
      if (!item) return;
      const author = item.botId ? p.chat.team.bots.find(b => b.id === item.botId) : undefined;
      const name = item.name || author?.name || "";
      const time = messageClock(item.time, t);
      if (!item.botId && !name && !time) return;
      const target: Target | undefined = item.botId ? {
        ...author, kind: "bot", id: item.botId, name, color: author?.color ?? item.color,
      } : undefined;
      return {
        name, time,
        avatar: target ? () => <Avatar target={target} team={p.chat.team} size={22} main={false} /> : undefined,
        badge: item.botId && item.botId === p.chat.target.admin ? t("管理员", "Admin") : undefined,
      };
    },
  };
  const embedded = {
    testID: "bot",
    placeholder: () => t(`发消息给 ${p.chat.target.name}`, `Message ${p.chat.target.name}`),
    blocked,
    send,
    stop,
    textOnly: { value: draft.text, change: draft.edit, sending: () => draft.sending() || stopping(), running: active },
  };
  return (
    <ConversationBody store={p.chat.store} compact={p.chat.compact} source={source} embedded={embedded}
      topOverlay={topOverlay()} bottomInsetHandled busy={p.busy} earlier={p.page?.cursor != null ? () => p.earlier(true) : undefined}
      start={p.page && !session() && p.chat.target.kind === "agent" ? p.start : undefined}
      readOnly={p.chat.readOnly ? p.chat.team.readOnly || t("只读", "Read only") : undefined}
      draftError={draft.saveFailed() ? t("草稿存储失败", "Draft storage unavailable") : undefined}>
      {p.pending()}
    </ConversationBody>
  );
}
