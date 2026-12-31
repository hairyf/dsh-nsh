import {
  WorkspaceTab,
  WorkspaceTabStrip,
} from "../../../../../client/app/features/workspace/workspace-tabs";
import { SideConversation } from "../../../../../client/app/features/workspace/side-conversation";
import { chatRows, quoteReply, type Row } from "../conversation/conversation-rows";
import { ReplyQuotes } from "../conversation/reply-quotes";
import { detectSecrets } from "../settings/secret-mask";
import { SideReply } from "../conversation/reply-row";
import type { Message } from "../../shared/api";
import { computed, signal, cleanup } from "nsh";
import { Menu } from "nsh/base";
import { Icon, colors, menuPopup } from "../../../../../client/components/gallery-ui";
import { Tool, Action } from "../../../../../client/app/features/sessions/controls";
import type { ChatProps } from "../contracts";

export const detailHeaderInset = 12;

// side-chat.js / team-core/actions.js. Closing the drawer is not side-close;
// side-close is reserved for the × on an individual tab.
export function sideChats(chat: ChatProps) {
  return sideChatsOf(chat.team, chat.target.id);
}
// A Bot's side chats, as the team state carries them.
export function sideChatsOf(roster: ChatProps["team"], botId: string) {
  const chats = roster?.sideChats?.[botId];
  return Array.isArray(chats) ? chats : [];
}
// Keep one editable draft per tab. A late acknowledgement can settle the
// original draft after a switch, never a newly opened tab with the same ID.
function sideDraft() {
  return { text: signal(""), version: 0, quotes: signal<{ text: string }[]>([]), pending: signal(false), fail: signal("") };
}
const drafts = new Map<string, ReturnType<typeof sideDraft>>();
function masked(text: string) {
  for (const { start, end, masked } of detectSecrets(text).reverse()) {
    text = text.slice(0, start) + masked + text.slice(end);
  }
  return text;
}
const keyOf = (chat: ChatProps, id: string) => JSON.stringify([chat.scope, chat.target.id, id]);
export function NewTab(p: {
  chat: ChatProps;
  selected: (chatId: string) => void;
  newWorker?: () => void;
}) {
  const { t, api } = p.chat;
  const pending = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function create() {
    if (pending() || p.chat.readOnly) return;
    pending.set(true);
    try {
      const { chatId } = await api.call<{ chatId: string }>("side-new", {
        sessionId: p.chat.target.id,
      });
      if (!chatId) throw Error(t("没有返回侧边对话 ID", "Missing side chat ID"));
      if (!closed) {
        p.selected(chatId);
        p.chat.refresh();
      }
    } catch (e) {
      if (!closed) p.chat.report(e);
    } finally {
      if (!closed) pending.set(false);
    }
  }
  return (
    <Menu
      align="end"
      {...menuPopup()}
      trigger={<Tool name="plus" label={t("新标签页", "New tab")} testID="bot-detail-add" />}
    >
      <Action
        label={t("侧边对话", "Side chat")}
        testID="bot-side-new"
        disabled={pending() || p.chat.readOnly}
        onSelect={create}
      />
      <If when={!!p.newWorker && !p.chat.readOnly}>
        <Action
          label={t("新工作会话", "New Worker Session")}
          testID="bot-worker-new"
          onSelect={() => p.newWorker?.()}
        />
      </If>
    </Menu>
  );
}
export function SideStrip(p: {
  workers?: boolean;
  newWorker?: () => void;
  chat: ChatProps;
  active: string;
  select: (id: string) => void;
  close: () => void;
}) {
  const { t, api } = p.chat;
  const removing = signal("");
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  async function remove(chatId: string) {
    if (removing() || p.chat.readOnly) return;
    removing.set(chatId);
    try {
      await api.call("side-close", { chatId });
      drafts.delete(keyOf(p.chat, chatId));
      if (!closed) {
        if (p.active === chatId) p.select("");
        p.chat.refresh();
      }
    } catch (e) {
      if (!closed) p.chat.report(e);
    } finally {
      if (!closed) removing.set("");
    }
  }
  const entries = computed(() => [
    { key: "", title: t("详情", "Details") },
    ...(p.workers ? [{ key: "@workers", title: t("工作会话", "Workers") }] : []),
    ...sideChats(p.chat).map((chat) => ({
      key: chat.id,
      title: masked(chat.entries[0]?.question ?? "").slice(0, 24) || t("侧边对话", "Side chat"),
    })),
  ]);
  return (
    <WorkspaceTabStrip
      label={t("工作区标签", "Workspace tabs")}
      wide={!p.chat.compact}
      endInset={detailHeaderInset}
      entries={entries()}
      renderTab={entry => {
        const id = () => entry().key;
        const selected = () => p.active === id();
        return (
          <WorkspaceTab
            testID={
              id() === "@workers"
                ? "bot-tab-workers"
                : id()
                  ? "bot-side-tab-" + id()
                  : "bot-tab-details"
            }
            title={entry().title}
            selected={selected()}
            icon={
              <Icon
                name={id() ? "chat" : "person"}
                size={15}
                tint={selected() ? colors.text : colors.muted}
              />
            }
            onPress={() => p.select(id())}
            close={
              id() && id() !== "@workers" && !p.chat.readOnly
                ? {
                    testID: "bot-side-close-" + id(),
                    label: t("删除侧边对话", "Delete side chat"),
                    onPress: () => void remove(id()),
                  }
                : undefined
            }
          />
        );
      }}
      add={
        p.chat.target.kind === "bot" ? (
          <NewTab chat={p.chat} selected={p.select} newWorker={p.newWorker} />
        ) : undefined
      }
      trailing={
        <Tool
          name="close"
          label={t("关闭详情", "Close details")}
          testID="bot-close-details"
          onPress={p.close}
        />
      }
    />
  );
}

export function SideChat(p: { chat: ChatProps; id: string }) {
  const { t, api } = p.chat;
  const chatId = p.id;
  const sessionId = p.chat.target.id;
  const key = keyOf(p.chat, chatId);
  const state = drafts.get(key) ?? sideDraft();
  drafts.set(key, state);
  const { text: draft, pending, fail, quotes } = state;
  const hasContent = () => quotes().length > 0;
  const focusRequest = signal(0);
  const chat = () => sideChats(p.chat).find(s => s.id === chatId);
  const entries = computed(() => {
    const items = chat()?.entries;
    return Array.isArray(items) ? items : [];
  });
  const answering = () => entries().find(entry => entry.status === "answering");
  const rows = computed(() => {
    const items: Message[] = [];
    for (const entry of entries()) {
      const { id, question, answer, status } = entry;
      items.push({ id, kind: "user", text: masked(question) });
      if (status === "answering") items.push({ id, kind: "bot", text: t("回答中…", "Answering…"), live: true });
      if (status === "failed" || status === "cancelled") {
        const text = status === "failed" ? entry.error || t("回答失败", "Answer failed") : t("已取消", "Cancelled");
        items.push({ id, kind: "notice", text: masked(text) });
      }
      if (answer && status !== "answering") items.push({ id, kind: "bot", text: masked(answer) });
    }
    return chatRows({ items }, t).rows;
  });
  let closed = false;
  cleanup(() => { closed = true; });
  const readOnly = () => p.chat.readOnly || key !== keyOf(p.chat, p.id) || !chat() || drafts.get(key) !== state;
  function edit(value: string) {
    if (closed || readOnly() || value === draft()) return;
    fail.set("");
    state.version++;
    draft.set(value);
  }
  function changeQuotes(next: { text: string }[]) {
    if (closed || readOnly()) return;
    fail.set("");
    quotes.set(next);
    focusRequest.update(n => n + 1);
  }
  async function send(value: string, entryId?: string) {
    const submitted = quotes(), version = state.version;
    const text = entryId ? "" : [...submitted.map(q => quoteReply(q.text)), value.trim()].filter(Boolean).join("\n\n");
    if (closed || pending() || readOnly()) return;
    if (entryId ? answering()?.id !== entryId : answering() || !text) return;
    pending.set(true);
    fail.set("");
    try {
      if (entryId) await api.call("side-cancel", { chatId, entryId });
      else {
        await api.call("side-ask", { sessionId, chatId, text });
        if (version === state.version) draft.set("");
        quotes.set(quotes().filter(q => !submitted.includes(q)));
      }
      if (!closed && key === keyOf(p.chat, p.id)) p.chat.refresh();
    } catch (e) {
      fail.set(masked(String(e)));
    } finally {
      pending.set(false);
    }
  }
  return (
    <SideConversation
      store={p.chat.store}
      t={t}
      caption={t("基于目前已有进展的回答，没有执行任何操作", "Answered from progress so far; nothing was run")}
      empty={t("在这里提问，不打断主对话", "Ask a side question without interrupting the main conversation")}
      source={{
        sessionId: () => key,
        rows,
        loading: () => false,
        error: () => "",
        retry: () => p.chat.refresh(),
        waiting: () => false,
        renderRow: row => row().kind === "notice" ? undefined : <SideReply row={row as () => Row} chat={p.chat}
          busy={pending()} cancel={id => void send("", id)}
          quote={text => changeQuotes([...quotes(), { text }])} />,
      }}
      error={fail}
      embedded={{
        testID: "bot-side",
        beforeInput: () => (
          <If when={!readOnly() && hasContent()}>
            <ReplyQuotes
              prefix="bot-side"
              t={t}
              quotes={quotes()}
              remove={(index) => changeQuotes(quotes().filter((_, i) => i !== index))}
            />
          </If>
        ),
        placeholder: () => t("问问目前做到哪了", "Ask about the work so far"),
        blocked: readOnly,
        send: value => void send(value),
        stop: () => {
          const entry = answering();
          if (entry) void send("", entry.id);
        },
        textOnly: {
          value: draft,
          change: edit,
          hasContent,
          focusRequest,
          sending: pending,
          running: () => !!answering(),
          readOnly,
          stopWhileDrafting: true,
        },
      }}
    />
  );
}
