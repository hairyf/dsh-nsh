import { cleanup, computed, effect, linkedSignal, platform, View, signal } from "nsh";
import { ConversationBody } from "../../../../client/app/features/chat/conversation-body";
import { column, type MessageSource } from "../../../../client/app/features/chat/message-list";
import { keyOf } from "../api";
import { activityKey, activityRow, chatRows, jumpKey, messageJumpTarget, type Row } from "./conversation-rows";
import { ReplyRow } from "./reply-row";
import { createReplyActivity, ReplyActivity, ReplyActivityDialog } from "./reply-activity";
import { SystemNotice } from "./system-notice";
import type { ConversationProps } from "./contracts";

import { newDraft } from "./reply-draft";
import { ReplyQuotes } from "./reply-quotes";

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

export function Conversation(p: ConversationProps & { headerHeight?: number; hidden?: boolean }) {
  const { api, t } = p.chat;
  const topOverlay = computed(() => titleFade(p.headerHeight));
  const owner = [p.chat.scope, keyOf(p.chat.target)];
  const focusRequest = signal(0);
  const stopping = signal(false);
  const session = () => !p.page ? "" : p.page.sessionId || (p.chat.target.kind === "room"
    ? p.page.roomId ?? p.chat.target.id : p.chat.target.sessionId ?? "");
  const currentSession = computed(session);
  const draft = computed(() => {
    const id = currentSession();
    return newDraft("ds-bot.draft.v2." + JSON.stringify([...owner, id]),
      id ? "ds-bot.draft." + JSON.stringify(owner) : undefined);
  });
  const hasContent = () => draft().quotes().length > 0;
  const activity = createReplyActivity(p);
  const active = activity.canStop;
  const blocked = () => !session() || p.chat.readOnly || p.busy || stopping();
  let disposed = false;
  cleanup(() => { disposed = true; });
  async function send(value: string) {
    const target = draft();
    if (disposed || blocked() || target.sending() || (!value.trim() && !hasContent())) return;
    target.edit(value);
    try {
      await target.send(api, session());
    } catch (e) {
      if (!disposed && draft() === target) p.chat.report(e);
    } finally {
      if (!disposed && draft() === target) p.refresh();
    }
  }
  async function stop() {
    if (blocked() || draft().sending() || !active()) return;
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

  const projection = computed(() => chatRows(draft().project(p.page, session()), t, p.chat.team.prefs?.thinking === true));
  function quote(text: string) {
    if (disposed || p.chat.readOnly || !session() || !text.trim()) return;
    draft().quote(text);
    focusRequest.update(n => n + 1);
  }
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
    rows: () => platform.desktop && activity.visible() ? [...projection().rows, activityRow] : projection().rows,
    loading: () => !p.page,
    error: () => p.error,
    retry: () => p.refresh(),
    waiting: () => false,
    reveal,
    renderNotice: key => {
      const notice = projection().notices.get(key);
      if (!notice) return;
      return <SystemNotice notice={projection().notices.get(key) ?? notice} t={t} />;
    },
    renderRow: row => {
      if (row().key === activityKey) return (
        <View style={{ ...column, paddingHorizontal: p.chat.compact ? 12 : 16 }}>
          <ReplyActivity activity={activity} />
        </View>
      );
      if (row().kind === "notice") return;
      return <ReplyRow chat={p.chat} row={row as () => Row} projection={projection}
        quote={quote} />;
    },
  };
  const embedded = {
    testID: "bot",
    beforeInput: () => (
      <If when={hasContent()}>
        <ReplyQuotes
          quotes={draft().quotes()}
          t={t}
          remove={(index) => {
            draft().removeQuote(index);
            focusRequest.update((n) => n + 1);
          }}
        />
      </If>
    ),
    placeholder: () => t(`发消息给 ${p.chat.target.name}`, `Message ${p.chat.target.name}`),
    blocked,
    send,
    stop,
    textOnly: { value: () => draft().text(), change: (text: string) => draft().edit(text), focusRequest, hasContent,
      hidden: () => !!p.hidden, sending: () => draft().sending() || stopping(), running: active },
  };
  return (
    <><ConversationBody store={p.chat.store} compact={p.chat.compact} source={source} embedded={embedded}
      topOverlay={topOverlay()} bottomInsetHandled busy={p.busy} earlier={p.page?.cursor != null ? () => p.earlier(true) : undefined}
      start={p.page && !session() && p.chat.target.kind === "agent" ? p.start : undefined}
      readOnly={p.chat.readOnly ? p.chat.team.readOnly || t("只读", "Read only") : undefined}
      draftError={draft().saveFailed() ? t("草稿存储失败", "Draft storage unavailable") : undefined}>
      {p.pending()}
      <If when={!platform.desktop && activity.visible()}><ReplyActivity activity={activity} /></If>
    </ConversationBody>
    <ReplyActivityDialog activity={activity} /></>
  );
}
