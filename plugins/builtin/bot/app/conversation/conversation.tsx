import { cleanup, computed, effect, linkedSignal, platform, View, signal, untracked } from "nsh";
import { ConversationBody } from "../../../../../client/app/features/chat/conversation-body";
import { Button } from "../../../../../client/components/gallery-ui";
import type { AttachmentDraft } from "../../../../../client/app/features/chat/composer-files";
import { localWorkspace } from "../../../../../client/shared/workspace-access";
import { column, type MessageSource } from "../../../../../client/app/features/chat/message-list";
import { keyOf } from "../../shared/api";
import { validateUploads } from "../../shared/uploads";
import {
  activityKey,
  activityRow,
  chatRows,
  jumpKey,
  messageJumpTarget,
  workerCards,
  type Row,
} from "./conversation-rows";
import { ReplyRow } from "./reply-row";
import { createReplyActivity, ReplyActivity, ReplyActivityDialog } from "./reply-activity";
import { SystemNotice } from "./system-notice";
import { WorkerDispatch } from "../details/workers";
import { WorkerCard } from "../details/worker-card";
import { liveAction } from "../live";
import { bindLiveDraft } from "../live/draft";
import { teamRouting } from "../../shared/worker";
import type { ConversationProps } from "../contracts";

import { newDraft } from "./reply-draft";
import { ReplyQuotes } from "./reply-quotes";

export function Conversation(p: ConversationProps & { headerHeight?: number; hidden?: boolean }) {
  const { api, t } = p.chat;
  const owner = [p.chat.scope, keyOf(p.chat.target)];
  const focusRequest = signal(0);
  const stopping = signal(false);
  const session = computed(() => p.sessionId);
  const draft = computed(() => {
    const id = session();
    return newDraft("ds-bot.draft.v2." + JSON.stringify([...owner, id]),
      id ? "ds-bot.draft." + JSON.stringify(owner) : undefined);
  });
  const hasContent = () => draft().quotes().length > 0 || draft().images().length > 0;
  const workspace = () => p.chat.target.workDir ?? p.chat.team.workspace ?? "";
  const attachments: AttachmentDraft = {
    draftGeneration: () => (session() && !p.chat.readOnly && !p.hidden ? draft() : undefined),
    draftImages: () => draft().images(),
    attachImages: (files) => {
      validateUploads([...draft().images(), ...files], p.chat.team.imageLimits);
      draft().attachImages(files);
    },
    removeImage: (index) => draft().removeImage(index),
    sending: () => draft().sending(),
    workspace,
  };
  effect(() => {
    const current = draft();
    return current.cancelUpload;
  });
  const activity = createReplyActivity(p);
  const active = activity.canStop;
  // A listed session owns its draft immediately, but only a live page can accept a send.
  const blocked = () => !p.page || !session() || p.chat.readOnly || p.busy || stopping();
  const live = bindLiveDraft(
    p.chat,
    session,
    () => draft().text(),
    (text) => draft().edit(text),
    () => blocked() || draft().sending() || !!p.hidden,
    () => p.page,
  );
  let disposed = false;
  cleanup(() => { disposed = true; });
  async function send(value: string) {
    const target = draft();
    if (disposed || blocked() || target.sending() || (!value.trim() && !hasContent())) return;
    target.edit(value);
    try {
      if (
        target.images().some((file) => file.directory) &&
        !localWorkspace(p.chat.store, workspace())
      )
        throw Error(t("请移除本地文件夹后重试。", "Remove local folders and try again."));
      validateUploads(target.images(), p.chat.team.imageLimits);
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

  const projection = computed(() =>
    chatRows(draft().project(p.page, session()), t, p.chat.team.prefs?.thinking === true),
  );
  const transcript = computed(() =>
    p.openWorker && p.page && teamRouting(p.chat.team)
      ? workerCards(projection(), p.chat.target, session())
      : { rows: projection().rows, cards: undefined },
  );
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
    session();
    navigation();
    return undefined;
  });
  effect(() => {
    const walk = request();
    if (!walk || !p.page || p.busy || p.error) return;
    const id = session();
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
    underfill: () =>
      p.page?.cursor != null && !p.busy && !p.error && !p.historyPaused && !request()
        ? p.earlier
        : undefined,
    rows: () =>
      platform.desktop && activity.visible()
        ? [...transcript().rows, activityRow]
        : transcript().rows,
    loading: () => !p.page,
    error: () => p.error,
    retry: () => p.refresh(),
    waiting: () => false,
    reveal,
    renderNotice: key => {
      const worker = untracked(() => transcript().cards?.get(key));
      if (worker && p.openWorker) {
        return (
          <WorkerCard
            chat={p.chat}
            worker={transcript().cards?.get(key) ?? worker}
            open={p.openWorker}
          />
        );
      }
      const message = projection().messages.get(key);
      if (
        message &&
        p.openWorker &&
        ((message.kind === "relay" && message.reply?.kind === "worker") ||
          (message.kind === "event" && message.event === "worker")) &&
        teamRouting(p.chat.team)
      ) {
        return <WorkerDispatch chat={p.chat} item={message} open={p.openWorker} />;
      }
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
    emptyAction: liveAction(p.chat, live),
    attachments,
    beforeInput: () => (
      <>
        <If when={draft().uploading()}>
          <Button
            testID="bot-cancel-upload"
            size="small"
            variant="secondary"
            label={t("取消上传", "Cancel upload")}
            onPress={() => draft().cancelUpload()}
          />
        </If>
        <If when={draft().quotes().length > 0}>
          <ReplyQuotes
            quotes={draft().quotes()}
            t={t}
            remove={(index) => {
              draft().removeQuote(index);
              focusRequest.update((n) => n + 1);
            }}
          />
        </If>
      </>
    ),
    placeholder: () => t(`发消息给 ${p.chat.target.name}`, `Message ${p.chat.target.name}`),
    blocked,
    send,
    stop,
    textOnly: { value: () => draft().text(), change: (text: string) => draft().edit(text), focusRequest, hasContent,
      readOnly: () => !session(), hidden: () => !!p.hidden, sending: () => draft().sending() || stopping(), running: active },
  };
  return (
    <><ConversationBody store={p.chat.store} compact={p.chat.compact} source={source} embedded={embedded}
      headerHeight={p.headerHeight} bottomInsetHandled busy={p.busy} earlier={p.page?.cursor != null ? () => p.earlier(true) : undefined}
      start={p.page && !session() && p.chat.target.kind === "agent" ? p.start : undefined}
      readOnly={p.chat.readOnly ? p.chat.team.readOnly || t("只读", "Read only") : undefined}
      draftError={draft().saveFailed() ? t("草稿存储失败", "Draft storage unavailable") : undefined}>
      {p.pending()}
      <If when={!platform.desktop && activity.visible()}><ReplyActivity activity={activity} /></If>
    </ConversationBody>
    <ReplyActivityDialog activity={activity} /></>
  );
}
