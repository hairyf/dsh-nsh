import { panelTools } from "./details/panel-tools";
import { conversationDraft } from "./conversation/reply-draft";
import { watchBotCompletions } from "./conversation/bot-completions";
import {
  batch,
  cleanup,
  computed,
  effect,
  lifecycle,
  linkedSignal,
  platform,
  Scroll,
  signal,
  Storage,
  Text,
  untracked,
  View,
} from "nsh";
import { viewport as windowSize } from "../../../../client/components/native/zoom";
import { ConversationPanels } from "../../../../client/app/shell/conversation-panels";
import { chrome } from "../../../../client/app/config/layout";
import { appShortcuts } from "../../../../client/app/config/shortcuts";
import { animateDetailPanel, createDetailSizing } from "../../../../client/app/shell/detail-layout";
import { BackHandler } from "nsh/mobile";
import { Button, colors } from "../../../../client/components/gallery-ui";
import { Actions } from "../../../../client/app/pages/layout";
import { createConversationCache } from "../../../../client/shared/conversation-cache";
import type { ModeProps as Props } from "@dsh-nsh/extensions";
import {
  DetailPanelKey,
  GlassKey,
  titleBarHeight,
  workspaceHeader,
} from "../../../../client/app/shell/chrome";
import { watchBotNotifications } from "../notice/subscription";
import {
  approvals,
  mergeHead,
  pendingItems,
  inboxTarget,
  botApi,
  currentPart,
  keyOf,
  roster,
  type Team,
  type Target,
  type Page,
} from "../shared/api";
import { ApprovalCard, QuestionCard, type PendingProps } from "./conversation/reply-pending";
import { SecretCard, secretKey } from "./conversation/secret-card";
import type { TeamState, Room } from "../notice/connection";
import { questionsForChat, secretRequestOf } from "../notice/pending";
import { inboxSummary } from "../notice/shared/inbox-text.js";
import { t as noticeText } from "../notice/i18n";
import { withLocale } from "./conversation/conversation-text";
import { replyStatus } from "./conversation/reply-status";
import { Creation } from "./creation/create";
import { keymap, LayoutAnimation, reduceMotion } from "nsh";
import { Search, GroupSearch } from "./sidebar/search";
import type { ChatProps, Translate, MessageJump, SidebarProps } from "./contracts";
import { Sidebar, StartupSidebar } from "./sidebar/sidebar";
import { Header, Recipients } from "./conversation/header";
import { Details } from "./details/details";
import { pendingWorkers } from "./details/workers";
import { Conversation } from "./conversation/conversation";
import { createHistory, cursorKey } from "./conversation/history";
import { Inbox } from "./sidebar/inbox";
import { botImages } from "../shared/images";
import { BotNews } from "./news";
function Action(p: {
  id?: string;
  label: string;
  press: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Button
      label={p.label}
      testID={p.id}
      disabled={p.disabled}
      variant={p.primary ? "primary" : "secondary"}
      onPress={p.press}
    />
  );
}
function Note(p: { text: string }) {
  return <Text style={{ padding: 12, fontSize: 14, color: colors.muted }}>{p.text}</Text>;
}
function polling(
  read: () => Promise<void>,
  delay: number | (() => number),
  foregroundOnly = false,
) {
  let timer: ReturnType<typeof setTimeout> | undefined,
    closed = false,
    busy = false,
    again = false;
  const error = signal("");
  const paused = () => foregroundOnly && lifecycle() === "background";
  async function refresh() {
    if (closed || paused()) return;
    if (busy) {
      again = true;
      return;
    }
    clearTimeout(timer);
    busy = true;
    try {
      await read();
      error.set("");
    } catch (e) {
      error.set(String(e));
    } finally {
      busy = false;
      if (!closed && !paused())
        timer = setTimeout(
          refresh,
          again ? 0 : error() ? 8000 : typeof delay === "number" ? delay : delay(),
        );
      again = false;
    }
  }
  cleanup(() => {
    closed = true;
    clearTimeout(timer);
  });
  if (foregroundOnly) {
    effect(() => {
      if (paused()) clearTimeout(timer);
      else untracked(() => void refresh());
    });
  } else void refresh();
  return { refresh, error };
}
export const dsBotStartup = {
  sidebarId: "bot-sidebar-pane",
  SidebarBody: StartupSidebar,
};

export function DsBotRoot(p: Props) {
  return (
    <Each of={[p.scope]} key={(id) => id}>
      {(scope) => (
        <TeamHome
          scope={scope()}
          store={p.store}
          compact={p.compact}
          switchMode={p.switchMode}
          desktopSidebar={p.desktopSidebar}
          openSettings={p.openSettings}
          settingsOpen={p.settingsOpen}
          suspended={p.suspended}
          Frame={p.Frame}
          sidebarContent={p.sidebarContent}
          notificationPath={p.notificationPath}
          consumeNotification={p.consumeNotification}
        />
      )}
    </Each>
  );
}
function animatePanels() {
  if (!reduceMotion())
    LayoutAnimation.configureNext({
      duration: 210,
      update: { type: "easeInEaseOut" },
      create: { type: "easeOut", property: "opacity", duration: 160 },
      delete: { type: "easeIn", property: "opacity", duration: 110 },
    });
}
const selections = new Map<string, string>();
function TeamHome(p: Props) {
  const Frame = p.Frame;
  const showingPage = () => p.sidebarContent?.active() ?? false;
  function report(e: unknown) {
    if (!disposed)
      p.store.showNotice("DS Bot", e instanceof Error ? e.message : String(e), "error");
  }
  const selectionKey = "ds-bot.selected." + p.scope;
  const selected = signal(selections.get(selectionKey) ?? "");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const restoring = signal(!selections.has(selectionKey));
  if (restoring()) {
    void Storage.getItem(selectionKey).then(
      (saved) => {
        if (!disposed && !pending && !selections.has(selectionKey) && saved && !creating())
          selected.set(saved);
      },
      () => {},
    ).finally(() => { if (!disposed) restoring.set(false); });
  }
  const jump = signal<MessageJump | undefined>(undefined);
  const recipientName = signal("");
  const sectionId = signal<string | undefined>(undefined);
  function select(id: string, message?: MessageJump) {
    narrowSidebar.set(false);
    jump.set(message ? { ...message } : undefined);
    if (disposed) return;
    p.sidebarContent?.close();
    pending = "";
    creating.set(null);
    composing.set(false);
    inbox.set(false);

    if (selected() !== id) setDetails(false);
    selections.set(selectionKey, id);
    selected.set(id);
    void Storage.setItem(selectionKey, id).catch(() => {});
  }
  const api = botApi(p.store);
  const images = botImages(api);
  cleanup(images.close);
  const previews = createConversationCache<Page>();
  cleanup(previews.clear);
  const t: Translate = (zh, en) => (p.store.settings().lang.startsWith("zh") ? zh : en);
  const team = signal<Team | undefined>(undefined),
    composing = signal(false),
    unread = signal<string[]>([]);
  const covered = () => p.settingsOpen?.() || p.suspended?.();
  const creating = signal<"bot" | "room" | null>(null);
  const details = signal(false);
  let pending = "",
    attempts = 0;
  const inbox = signal(false);
  const waiting = computed(() => pendingItems(team()));
  const targets = computed(() => (team() ? roster(team()!) : []));
  const initialSettings = signal(false);
  let pendingSettings = false;
  let pendingJump: MessageJump | undefined;
  function openListed(id: string, message?: MessageJump, settingsAfterCreate = false) {
    if (disposed) return;
    if (targets().some((row) => keyOf(row) === id)) {
      if (
        id.startsWith("agent:") &&
        message?.sessionId &&
        targets().find((row) => keyOf(row) === id)?.sessionId !== message.sessionId
      ) {
        report(t("此 Agent 的历史对话不可用", "Historical Agent chat unavailable"));
        return;
      }
      setDetails(false);
      select(id, message);
      initialSettings.set(settingsAfterCreate);
      if (settingsAfterCreate) setDetails(true);
    } else {
      pendingSettings = settingsAfterCreate;
      pending = id;
      pendingJump = message;
      attempts = 0;
      void poll.refresh();
    }
  }
  effect(() => {
    const path = p.notificationPath?.();
    if (!path) return;
    void Promise.resolve().then(() => {
      if (disposed || path !== p.notificationPath?.()) return;
      p.consumeNotification?.();
      if (path.length === 1 && path[0] === "needs" && !inbox()) openInbox();
      if (path.length === 2 && ["bot", "room", "agent"].includes(path[0]))
        openListed(path.join(":"));
    });
  });
  const active = computed(() => targets().filter((x) => keyOf(x) === selected()));
  const showMain = () => showingPage() || !!active().length || inbox() || composing() || !!creating();
  const narrow = () => !platform.desktop || p.compact;
  // Only a pane transition resets a manual drawer choice, not a new roster for the same pane.
  const pane = computed(() => {
    if (!narrow()) return "wide";
    if (showMain() || restoring() || (selected() && !team())) return "content";
    return "empty";
  });
  const narrowSidebar = linkedSignal(() => pane() === "empty");
  watchBotNotifications(p.store, p.scope, team, () =>
    showingPage() || inbox() || creating() || composing() || narrowSidebar()
      ? "" : selected(),
  );
  const completions = watchBotCompletions(p.store);
  function visibleChat() {
    return showingPage() ||
      inbox() ||
      creating() ||
      composing() ||
      covered() ||
      search() !== null ||
      (narrow() && narrowSidebar()) ||
      (details() && !sizing.wide())
      ? ""
      : selected();
  }
  // host/mobile.js notices: never replay the retained ring on first connection or a gap.
  let boot = "",
    since = 0;
  polling(async () => {
    const batch = await api.call<{
      boot: string;
      seq: number;
      reset: boolean;
      notices: { kind: string; botId?: string; roomId?: string; seq: number }[];
    }>("notices", { boot, since });
    if (disposed || !batch?.boot || !Number.isInteger(batch.seq) || !Array.isArray(batch.notices))
      return;
    if (boot === batch.boot && !batch.reset) {
      const messages = new Set<string>(),
        groups = new Set<string>();
      for (const event of batch.notices) {
        if (event.seq <= since) continue;
        if (event.kind === "group" && event.roomId) groups.add("room:" + event.roomId);
        if (event.kind === "message" && event.botId) messages.add(event.botId);
      }
      const snapshot = team();
      if (!snapshot) return;
      const ids = new Set<string>();
      for (const bot of snapshot.bots) {
        if (!messages.has(bot.id)) continue;
        const id = completions.currentPart(bot);
        ids.add(id);
        await completions.project(id, !!snapshot.work?.bots?.[bot.id]).catch(() => {});
        if (disposed) return;
      }
      const visible = visibleChat(),
        keys = new Set(unread());
      const next = completions.sync(snapshot, visible, {}, ids);
      for (const bot of snapshot.bots) {
        const id = completions.currentPart(bot);
        if (ids.has(id) && next[id]) keys.add("bot:" + bot.id);
      }
      for (const key of groups) if (key !== visible) keys.add(key);
      if (keys.size !== unread().length) unread.set([...keys]);
    }
    boot = batch.boot;
    since = batch.seq;
  }, 5000);
  // The shared bridge has no DS Bot SSE feed. Sample active foreground turns at
  // the phrase cadence; keep the existing idle/background and error backoff.
  const poll = polling(async () => {
    const next = await api.state(team());
    if (disposed) return;
    team.set(next);
    if (!pending) return;
    if (roster(next).some((row) => keyOf(row) === pending))
      openListed(pending, pendingJump, pendingSettings);
    else if (++attempts >= 4) {
      pending = "";
      report(t("找不到此会话", "Chat not found"));
    }
  }, () => {
    const chat = active()[0], snapshot = team();
    if (!chat || !snapshot || !visibleChat()) return 5000;
    const status = replyStatus(snapshot, chat, undefined, platform.desktop);
    return status.canStop || status.entry ? 800 : 5000;
  });
  function create(kind: "bot" | "room", name = "", section?: string) {
    p.sidebarContent?.close();
    narrowSidebar.set(false);
    sectionId.set(section);
    recipientName.set(name);
    pending = "";
    creating.set(kind);
  }
  function chatBack() {
    // Opening the drawer must not clear the live chat or its history.
    if (narrow() && active().length) narrowSidebar.set(true);
    else select("");
  }
  function close() {
    if (showingPage()) {
      p.sidebarContent?.back();
      return;
    }
    pending = "";
    if (creating()) creating.set(null);
    else if (composing()) composing.set(false);
    else if (inbox()) inbox.set(false);
    else if (details()) setDetails(false);
    else chatBack();
  }
  function compose() {
    narrowSidebar.set(false);
    if (!team()) return;
    p.sidebarContent?.close();
    recipientName.set("");
    pending = "";
    creating.set(null);
    inbox.set(false);
    composing.set(true);
  }
  function openInbox() {
    const open = showingPage() || !inbox();
    p.sidebarContent?.close();
    narrowSidebar.set(false);
    pending = "";
    creating.set(null);
    composing.set(false);
    inbox.set(open);
  }
  const sidebarWidth = () => (p.desktopSidebar.folded() ? 0 : p.desktopSidebar.width());
  const rail = () => !narrow() && sidebarWidth() > 0 && sidebarWidth() < chrome.sidebar.min;
  const sizing = createDetailSizing(sidebarWidth);
  function setDetails(open: boolean) {
    if (details() === open) return;
    batch(() => {
      if (sizing.wide()) animateDetailPanel(open);
      details.set(open);
    });
  }
  const search = signal<string | null>(null);
  effect(() => {
    const id = visibleChat();
    if (!id || !unread().includes(id)) return;
    void Promise.resolve().then(() => {
      if (disposed || id !== visibleChat()) return;
      const snapshot = team();
      if (snapshot) completions.sync(snapshot, id, {}, new Set());
      unread.set(unread().filter((key) => key !== id));
    });
  });
  function fold() {
    if (narrow()) {
      narrowSidebar.set(true);
      return;
    }
    animatePanels();
    p.desktopSidebar.setFolded(!p.desktopSidebar.folded());
  }
  effect(() => {
    if (platform.os === "android" && showMain() && !covered() && !narrowSidebar())
      return BackHandler.on("press", () => {
        close();
        return true;
      });
  });
  const shared = { store: p.store, scope: p.scope, t, api, report, refresh: poll.refresh };
  function creation(kind: "bot" | "room") {
    return (
      <Creation
        kind={kind}
        sectionId={sectionId()}
        initialName={recipientName()}
        team={team()!}
        api={api}
        t={t}
        refresh={poll.refresh}
        back={composing() ? close : undefined}
        cancel={() => {
          close();
          composing.set(false);
        }}
        created={(id) => {
          creating.set(null);
          composing.set(false);
          openListed(id, undefined, id.startsWith("bot:"));
        }}
        report={report}
      />
    );
  }
  const sidebar: SidebarProps = {
    ...shared,
    get compact() {
      return narrow();
    },
    get team() {
      return team();
    },
    get targets() {
      return targets();
    },
    get selected() {
      return showingPage() || inbox() || composing() || creating() ? "" : selected();
    },
    get inbox() {
      return !showingPage() && inbox();
    },
    get count() {
      return waiting().length;
    },
    select: openListed,
    get rail() {
      return rail();
    },
    search,
    toggleRail: () => p.desktopSidebar.resize(chrome.sidebar.initial),
    get unread() {
      return unread();
    },
    edit: (target) => openListed(keyOf(target), undefined, true),
    markUnread: (key) => {
      if (selected() === key && !inbox() && !composing() && !creating()) select("");
      if (!unread().includes(key)) unread.set([...unread(), key]);
    },
    get pluginsOpen() {
      return p.sidebarContent?.active("plugins");
    },
    openPlugins: p.sidebarContent && (() => {
      narrowSidebar.set(false);
      pending = "";
      if (sidebar.pluginsOpen) p.sidebarContent?.close();
      else p.sidebarContent?.openPlugins();
    }),
    openInbox,
    compose,
    create: (kind, section) => create(kind, "", section),
    settings: () => {
      narrowSidebar.set(false);
      pending = "";
      p.openSettings?.();
    },
    switchMode: p.switchMode,
  };
  function SidebarBody() {
    return (
      <>
        <Sidebar
          {...sidebar}
          compact={narrow()}
          team={team()}
          targets={targets()}
          selected={sidebar.selected}
          inbox={sidebar.inbox}
          pluginsOpen={sidebar.pluginsOpen}
          count={waiting().length}
          rail={rail()}
          unread={unread()}
        />
        <If when={!!poll.error()}>
          <View style={{ gap: 8, padding: 12 }}>
            <Note text={poll.error()} />
            <Button testID="bot-refresh" label={t("重试", "Retry")} onPress={poll.refresh} />
          </View>
        </If>
      </>
    );
  }
  effect(() => {
    if (covered()) return;
    return keymap.bind(appShortcuts(p.store.settings().shortcuts).search, () => {
      if (!creating()) search.set(search() === null ? "" : null);
    });
  });
  function Content() {
    return (
      <>
        <If when={!showMain()}>
          <If when={!platform.desktop}>
            <View style={{ ...workspaceHeader, paddingLeft: 12, alignItems: "flex-start" }}>
              <GlassKey testID="chat-open-drawer" icon="sidebar" label={t("对话", "Chats")} action={fold} />
            </View>
          </If>
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Button
              testID="bot-empty-compose"
              icon="chat-plus"
              variant="ghost"
              label={t("新建聊天", "New chat")}
              disabled={!team()}
              onPress={compose}
            />
          </View>
        </If>
        <If when={!!team()}><TeamContent /></If>
      </>
    );
  }
  const panelToggle = signal<(() => void) | undefined>(undefined);
  function TitleActions() {
    return (
      <If when={panelToggle()}>
        <DetailPanelKey
          testID={
            details() &&
            (sizing.wide() || (platform.os === "windows" && sizing.layout().mode === "page"))
              ? "bot-close-details"
              : undefined
          }
          open={details()}
          zh={p.store.settings().lang.startsWith("zh")}
          action={() => panelToggle()?.()}
        />
      </If>
    );
  }
  function TeamContent() {
    return (
      <>
        <If when={creating() === "bot"}>{creation("bot")}</If>
        <If when={creating() === "room"}>{creation("room")}</If>
        <If when={!creating() && composing()}>
          <Recipients
            team={team()!}
            api={api}
            t={t}
            report={report}
            initialName={recipientName()}
            select={openListed}
            create={create}
            close={close}
            compact={narrow()}
          />
        </If>
        <If when={!creating() && inbox()}>
          <Inbox
            team={team()!}
            t={t}
            compact={narrow()}
            count={waiting().length}
            replies={targets().filter((item) => unread().includes(keyOf(item)))}
            open={select}
            close={close}
            items={waiting()}
            waiting={(rows) => (
              <View>
                <Each of={rows} key={(item) => item.id}>
                  {(i) => (
                    <InboxRow
                      report={report}
                      item={i()}
                      target={inboxTarget(i(), targets())}
                      select={select}
                      team={team()!}
                      api={api}
                      t={t}
                      refresh={poll.refresh}
                      readOnly={!!team()?.readOnly}
                    />
                  )}
                </Each>
              </View>
            )}
          />
        </If>
        <If when={!creating() && !composing() && !inbox()}>
          <Each
            of={active()}
            key={(row) =>
              row.kind === "agent" ? keyOf(row) + ":" + row.sessionId : keyOf(row)
            }
          >
            {(target) => (
              <ConversationPane
                {...shared}
                previews={previews}
                images={images}
                suspended={() => !!covered() || showingPage() || (narrow() && narrowSidebar())}
                compact={narrow()}
                sizing={sizing}
                setDetails={setDetails}
                bindToggle={(toggle) => {
                  panelToggle.set(toggle);
                  return () => { if (panelToggle() === toggle) panelToggle.set(undefined); };
                }}
                openSettings={p.openSettings}
                initialSettings={initialSettings()}
                details={details}
                jump={jump()}
                onJump={(message) => jump.set({ ...message })}
                openCopy={(id) => {
                  if (selected() === keyOf(target()) && !creating())
                    openListed("bot:" + id);
                }}
                target={target()}
                team={team()!}
                back={chatBack}
                readOnly={!!team()?.readOnly}
              />
            )}
          </Each>
        </If>
      </>
    );
  }
  function Overlays() {
    return (
      <>
        <If when={!!team()}>
          <BotNews
            store={p.store}
            team={team()!}
            scope={p.scope}
            t={t}
            suspended={
              !!covered() || showingPage() || !!creating() || composing() || search() !== null
            }
            openPlugins={sidebar.openPlugins}
            openSettings={() => p.openSettings?.("plugin:ds-bot:intent")}
          />
        </If>
        <If when={search() !== null && !creating() && !covered()}>
          <Search
            sidebar={sidebar}
            start={search()}
            close={() => search.set(null)}
            newSection={() => {
              api.call("section-save", {}).then(poll.refresh).catch(report);
            }}
          />
        </If>
      </>
    );
  }
  return (
    <Frame
      ids={{ root: "ds-bot-root", sidebar: dsBotStartup.sidebarId, drawer: "bot-mobile-drawer" }}
      layout={{
        rail,
        width: sidebarWidth,
        minWidth: chrome.sidebar.rail,
        maxWidth: chrome.sidebar.max,
        minContentWidth: 320,
        resize: p.desktopSidebar.resize,
        fold,
        search: () => search.set(""),
        drawerOpen: () => narrowSidebar() && !covered(),
        setDrawer: (open) => narrowSidebar.set(open),
        insetContent: true,
      }}
      SidebarBody={SidebarBody}
      sharedTitle={!!panelToggle()}
      TitleActions={TitleActions}
      Content={Content}
      Overlays={Overlays}
    />
  );
}
function ConversationPane(
  p: ChatProps & {
    previews: ReturnType<typeof createConversationCache<Page>>;
    sizing: ReturnType<typeof createDetailSizing>;
    setDetails: (open: boolean) => void;
    bindToggle: (toggle: () => void) => () => void;
    initialSettings: boolean;
    onJump: (message: MessageJump) => void;
  },
) {
  const searching = signal(false);
  const headerHeight = signal(60);
  const { api, t, details, setDetails, previews, scope } = p;
  const targetKey = keyOf(p.target);
  const part = currentPart(p.target);
  const previewKey = (id: string) => [scope, targetKey, id];
  const preview = signal(previews.read(previewKey(part)));
  const page = signal<Page | undefined>(undefined), pending = signal(false);
  // A new part can be ready before the next roster or transcript arrives.
  const startedSession = signal<{ id: string; previous: string } | undefined>(undefined);
  const history = createHistory(p, page);
  let disposed = false;
  cleanup(() => {
    disposed = true;
    revision++;
    const current = page();
    if (current) {
      // An empty head can still have a visible page of older messages.
      // Only a fresh head can supply a cursor for subsequent pagination.
      const earlier = history.earlier();
      previews.save(previewKey(current.sessionId ?? part), {
        sessionId: current.sessionId,
        roomId: current.roomId,
        items: current.items.length || !earlier ? current.items : earlier.items,
      });
    }
  });
  let revision = 0;
  const poll = polling(
    async () => {
      const before = revision;
      const result = await api.chat(p.target);
      if (before !== revision) return;
      const started = startedSession();
      if (started && result.sessionId === started.previous && started.previous !== started.id)
        return;
      const next = mergeHead(page(), result);
      if (
        page()?.sessionId !== next.sessionId ||
        cursorKey(page()?.cursor) !== cursorKey(next.cursor)
      ) {
        revision++;
        history.reset();
      }
      if (JSON.stringify(next) !== JSON.stringify(page())) page.set(next);
      if (next.sessionId) startedSession.set(undefined);
      preview.set(undefined);
    },
    1800,
    true,
  );
  const session = () =>
    page()?.sessionId ?? startedSession()?.id ?? preview()?.sessionId ??
    (p.target.kind === "room" ? p.target.id : (p.target.sessionId ?? ""));
  async function start() {
    if (p.readOnly || pending() || disposed) return;
    pending.set(true);

    try {
      const previous = session();
      const started = await api.start(p.target, previous);
      if (disposed) return;
      if (!started?.sessionId) throw Error(t("会话未创建", "Session was not created"));
      revision++;
      history.reset();
      previews.remove(previewKey(page()?.sessionId ?? part));
      startedSession.set({ id: started.sessionId, previous });
      preview.set(undefined);
      page.set(undefined);
      setDetails(false);
      p.refresh();
      void poll.refresh();
    } catch (e) {
      p.report(e);
    } finally {
      pending.set(false);
    }
  }
  const merged = computed(() => {
    const current = page();
    return current
      ? {
          ...current,
          sessionId: session(),
          cursor: history.cursor(),
          items: [...(history.earlier()?.items ?? []), ...current.items],
        }
      : preview();
  });
  const requests = computed(() => approvals(p.team, p.target, session()));
  const secrets = computed(() =>
    p.target.kind === "bot"
      ? (p.team.secretRequests?.[p.target.id] ?? []).filter(
          (request) => request.status === "pending" && request.roomId === undefined,
        )
      : [],
  );
  const questions = computed(() => questionsForChat(p.team as TeamState, {
    sessionId: session(), room: p.target.kind === "room" ? p.target as Room : undefined,
  }));
  const running = computed(() => replyStatus(p.team, p.target, page(), platform.desktop).canStop);
  // A turn may settle between page polls. Fetch the final answer as soon as
  // work ends, even if the last page was read just before turn/end.
  let wasRunning = false;
  effect(() => {
    const active = running();
    if (wasRunning && !active) {
      const frame = requestAnimationFrame(() => void poll.refresh());
      wasRunning = active;
      return () => cancelAnimationFrame(frame);
    }
    wasRunning = active;
  });
  function refresh() {
    void poll.refresh();
    p.refresh();
  }
  function cards() {
    return (
      <If when={requests().length + questions().length + secrets().length > 0}>
        <Scroll style={{ maxHeight: Math.min(320, windowSize().height * 0.36), flexShrink: 1 }}>
          <View style={{ gap: 8, paddingHorizontal: 12 }}>
            <Each of={requests()} key={(a) => a.id}>
              {(a) => <ApprovalCard chat={p} request={a()} />}
            </Each>
            <Each of={secrets()} key={secretKey}>
              {(request) => <SecretCard chat={p} request={request()} botName={p.target.name} />}
            </Each>
            <Each of={questions()} key={q => JSON.stringify([q.sessionId, q.question.id])}>
              {q => <QuestionCard chat={p} session={q().sessionId} botName={q().botName} question={q().question} />}
            </Each>
          </View>
        </Scroll>
      </If>
    );
  }
  const draft = conversationDraft(p, session);
  const worker = signal<string | undefined>(undefined);
  const tools = panelTools(p, session, draft, {
    running: () => running() || !!page()?.running,
    reveal() {
      worker.set(undefined);
      setDetails(true);
    },
  });
  const closeDetails = () => {
    worker.set(undefined);
    setDetails(false);
  };
  const toggleDetails = () => {
    if (details()) return closeDetails();
    if (pendingWorkers(p).length) worker.set("");
    setDetails(true);
  };
  cleanup(p.bindToggle(toggleDetails));
  let detailBack = closeDetails;
  function bindBack(handler: () => void) {
    detailBack = handler;
    return () => { if (detailBack === handler) detailBack = closeDetails; };
  }
  const fullWidth = () => platform.os === "windows" && p.sizing.layout().mode === "page";
  function DetailPane() {
    return (
      <If when={details() || (p.sizing.wide() && tools.tabs().length > 0)}>
        <View testID="bot-detail-pane" style={{ flex: 1 }}>
          <Details
            docked={p.sizing.wide() || fullWidth()}
            fullWidth={fullWidth()}
            worker={worker}
            tools={tools}
            chat={p}
            bindBack={bindBack}
            close={closeDetails}
            refresh={poll.refresh}
            start={start}
            busy={pending() || !page()}
            initialSettings={p.initialSettings}
            running={running()}
          />
        </View>
      </If>
    );
  }
  return (
    <ConversationPanels
      details={p.sizing}
      shown={!!details()}
      keepMounted={tools.tabs().length > 0}
      compact={p.compact}
      zh={p.store.settings().lang.startsWith("zh")}
      dismiss={() => platform.os === "android" ? detailBack() : closeDetails()}
      Panel={DetailPane}
    >
      <If when={platform.desktop}>
        <View desktop={{ windowDrag: true }} style={{ height: titleBarHeight(), flexShrink: 0 }} />
      </If>
      <View
        testID="bot-conversation-header"
        style={
          platform.desktop
            ? {
                position: "absolute",
                top: titleBarHeight(),
                left: 0,
                right: 0,
                zIndex: 1,
                pointerEvents: "box-none",
              }
            : { flexShrink: 0 }
        }
        onLayout={({ bounds }) => {
          if (bounds.size.height > 0) headerHeight.set(bounds.size.height);
        }}
      >
        <Header
          toggleDetails={toggleDetails}
          chat={p}
          search={() => searching.set(true)}
        />
      </View>
      <If when={searching()}>
        <GroupSearch
          chat={p}
          close={() => searching.set(false)}
          select={(message) => {
            searching.set(false);
            p.onJump(message);
          }}
        />
      </If>
      <Conversation
        draft={draft}
        openWorker={(id) => {
          worker.set(id);
          setDetails(true);
        }}
        chat={p}
        sessionId={session()}
        hidden={details() && !p.sizing.wide()}
        headerHeight={platform.desktop ? headerHeight() : undefined}
        page={merged()}
        refresh={refresh}
        start={start}
        busy={pending() || !!preview() || history.loading()}
        earlier={history.load}
        historyPaused={history.paused()}
        error={poll.error()}
        pending={cards}
      />
    </ConversationPanels>
  );
}
function InboxRow(
  p: PendingProps & {
    item: ReturnType<typeof pendingItems>[number];
    target?: Target;
    select: (key: string) => void;
  },
) {
  const { t } = p;
  const alert = () => p.item.kind === "event-alert" && !!p.item.ref;
  const dismissing = signal(false);
  async function dismiss() {
    const { ref, at } = p.item;
    if (!ref || p.readOnly || dismissing()) return;
    dismissing.set(true);
    try {
      await p.api.call("dismiss-event-alert", { ref, ...(at !== undefined ? { at } : {}) });
      await p.refresh();
    } catch (e) {
      p.report(e);
    } finally {
      dismissing.set(false);
    }
  }
  function summary() {
    if (alert() || (p.item.kind === "secret" && p.team.inbox?.items))
      return withLocale(t("zh", "en") === "zh" ? "zh" : "en", () =>
        inboxSummary(p.item, noticeText),
      );
    return [p.item.kind, p.item.taskTitle, p.item.tool, p.item.text].filter(Boolean).join(" · ");
  }
  const requests = () =>
    p.item.kind === "approval"
      ? (p.team.work?.approvals ?? []).filter((a) => a.id === p.item.ref)
      : [];
  const secrets = () => {
    if (p.item.kind !== "secret") return [];
    const request = secretRequestOf(p.team as TeamState, p.item);
    return request?.status === "pending" ? [request] : [];
  };
  const questions = () => {
    const q =
      p.item.kind === "question" && p.item.sessionId && p.team.questions?.[p.item.sessionId];
    return q && q.id === p.item.ref ? [q] : [];
  };
  function openChat() {
    if (p.target) p.select(keyOf(p.target));
  }
  if (alert())
    return (
      <View style={{ gap: 6, paddingVertical: 10 }}>
        <Actions>
          <View style={{ flexGrow: 1, flexBasis: 120 }}>
            <Text style={{ color: colors.muted }}>
              {[p.target?.name, t("提醒", "Alert")].filter(Boolean).join(" · ")}
            </Text>
          </View>
          <If when={!!p.target}>
            <Button
              testID={"bot-open-" + p.item.id}
              label={t("在聊天中查看", "View in chat")}
              size="small"
              variant="ghost"
              onPress={openChat}
            />
          </If>
        </Actions>
        <Actions>
          <View style={{ flexGrow: 1, flexBasis: 120 }}>
            <Text style={{ color: colors.text }}>{summary()}</Text>
          </View>
          <Button
            testID={"bot-dismiss-" + p.item.id}
            label={t("关闭", "Dismiss")}
            variant="secondary"
            size="small"
            disabled={p.readOnly || dismissing()}
            onPress={dismiss}
          />
        </Actions>
      </View>
    );
  return (
    <View style={{ gap: 6, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border }}>
      <Text style={{ color: colors.muted }}>
        {p.item.group === "decide"
          ? t("待决定", "Your call")
          : p.item.group === "fix"
            ? t("需处理", "Needs a fix")
            : t("建议", "Suggestions")}
      </Text>
      <If when={!requests().length && !questions().length && !secrets().length}>
        <Text style={{ color: colors.text }}>{summary()}</Text>
      </If>
      <Each of={requests()} key={(a) => a.id}>
        {(a) => <ApprovalCard chat={p} request={a()} />}
      </Each>
      <Each of={secrets()} key={secretKey}>
        {(request) => (
          <SecretCard
            chat={p}
            request={request()}
            botName={p.team.bots.find((bot) => bot.id === p.item.botId)?.name}
          />
        )}
      </Each>
      <Each of={questions()} key={(q) => q.id}>
        {(q) => <QuestionCard chat={p} session={p.item.sessionId!} question={q()} />}
      </Each>
      <If
        when={!!p.target}
        else={
          <If when={!secrets().length}>
            <Note text={t("请在电脑上处理", "Handle on the computer.")} />
          </If>
        }
      >
        <Action
          id={"bot-open-" + p.item.id}
          label={t("打开会话 · ", "Open chat · ") + (p.target?.name ?? "")}
          press={openChat}
        />
      </If>
    </View>
  );
}
