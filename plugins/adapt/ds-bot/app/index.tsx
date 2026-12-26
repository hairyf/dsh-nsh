import {
  frameLayout,
  FALLBACK_SIDEBAR_WIDTH,
  MIN_CHAT,
  SIDEBAR_MIN,
  SIDEBAR_MAX,
  DETAIL_MIN,
} from "./frame-layout";
import { watchBotCompletions } from "./bot-completions";
import {
  cleanup,
  computed,
  effect,
  windowSize,
  platform,
  Scroll,
  signal,
  Storage,
  Text,
  View,
} from "nsh";
import { Input, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { BackHandler } from "nsh/mobile";
import { Button, colors } from "../../../../client/components/gallery-ui";
import type { ModeProps as Props } from "../../types";
import { watchBotNotifications } from "../notifications";
import {
  approvals,
  mergeHead,
  pendingItems,
  inboxTarget,
  type Approval,
  botApi,
  keyOf,
  roster,
  type Team,
  type Target,
  type Page,
  type Question,
} from "../api";
import { Answers } from "./choices";
import { Creation } from "./create";
import { keymap, LayoutAnimation, reduceMotion } from "nsh";
import { Search, GroupSearch } from "./search";
import type { ChatProps, Translate, MessageJump, SidebarProps } from "./contracts";
import { Sidebar } from "./sidebar";
import { Header, Recipients } from "./header";
import { Details } from "./details";
import { Conversation } from "./conversation";
import { createHistory, cursorKey } from "./history";
import { Inbox } from "./inbox";
const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const field = {
  paddingHorizontal: 12,
  paddingVertical: 10,
  borderRadius: 14,
  borderWidth: 1,
  fontSize: 15,
  minHeight: 44,
} as const;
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
function polling(read: () => Promise<void>, delay: number) {
  let timer: ReturnType<typeof setTimeout> | undefined,
    closed = false,
    busy = false,
    again = false;
  const error = signal("");
  async function refresh() {
    if (closed) return;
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
      if (!closed) timer = setTimeout(refresh, again ? 0 : error() ? 8000 : delay);
      again = false;
    }
  }
  cleanup(() => {
    closed = true;
    clearTimeout(timer);
  });
  void refresh();
  return { refresh, error };
}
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
function setDetails(details: ChatProps["details"], open: boolean) {
  if (details() === open) return;
  animatePanels();
  details.set(open);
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
  if (!selections.has(selectionKey)) {
    void Storage.getItem(selectionKey).then(
      (saved) => {
        if (!disposed && !pending && !selections.has(selectionKey) && saved && !creating())
          selected.set(saved);
      },
      () => {},
    );
  }
  const jump = signal<MessageJump | undefined>(undefined);
  const recipientName = signal("");
  const sectionId = signal<string | undefined>(undefined);
  const narrowSidebar = signal(false);
  function select(id: string, message?: MessageJump) {
    narrowSidebar.set(false);
    jump.set(message ? { ...message } : undefined);
    if (disposed) return;
    p.sidebarContent?.close();
    pending = "";
    creating.set(null);
    composing.set(false);
    inbox.set(false);

    if (selected() !== id) setDetails(details, false);
    selections.set(selectionKey, id);
    selected.set(id);
    void Storage.setItem(selectionKey, id).catch(() => {});
  }
  const api = botApi(p.store);
  const t: Translate = (zh, en) => (p.store.settings().lang.startsWith("zh") ? zh : en);
  const team = signal<Team | undefined>(undefined),
    composing = signal(false),
    unread = signal<string[]>([]);
  const settings = () => p.settingsOpen?.() ?? false;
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
      setDetails(details, false);
      select(id, message);
      initialSettings.set(settingsAfterCreate);
      if (settingsAfterCreate) setDetails(details, true);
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
      if (path.length === 2 && ["bot", "room", "agent"].includes(path[0]))
        openListed(path.join(":"));
    });
  });
  watchBotNotifications(p.store, p.scope, team, () =>
    showingPage() || inbox() || creating() || composing() || narrowSidebar()
      ? "" : selected(),
  );
  const active = computed(() => targets().filter((x) => keyOf(x) === selected()));
  const completions = watchBotCompletions(p.store);
  function visibleChat() {
    return showingPage() ||
      inbox() ||
      creating() ||
      composing() ||
      settings() ||
      search() !== null ||
      (narrow() && narrowSidebar()) ||
      (details() && (narrow() || frame().panel !== "shown"))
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
  }, 5000);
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
      p.sidebarContent?.close();
      return;
    }
    pending = "";
    if (creating()) creating.set(null);
    else if (composing()) composing.set(false);
    else if (inbox()) inbox.set(false);
    else if (details()) setDetails(details, false);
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
  const showMain = () => showingPage() || !!active().length || inbox() || composing() || !!creating();
  const narrow = () => !platform.desktop || p.compact;
  if (platform.desktop) {
    // Open on entry to an empty compact pane, not on each roster refresh after dismissal.
    let previous = "";
    effect(() => {
      const pane = !narrow() ? "wide" : showMain() ? "content" : "empty";
      if (pane === previous) return;
      previous = pane;
      narrowSidebar.set(pane === "empty");
    });
  }
  const sidebarWidth = signal(FALLBACK_SIDEBAR_WIDTH);
  const frame = computed(() =>
    frameLayout({
      viewport: windowSize().width,
      sidebarWidth: sidebarWidth(),
      pref: narrow() ? "hidden" : p.desktopSidebar.folded() ? "rail" : "open",
      panel: !showingPage() && details() ? { yielded: true } : null,
    }),
  );
  const rail = () => frame().left === "rail";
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
    // The details panel can temporarily displace an expanded sidebar.
    if (rail() && !p.desktopSidebar.folded()) details.set(false);
    else p.desktopSidebar.setFolded(!rail());
  }
  effect(() => {
    if (platform.os === "android" && showMain() && !settings() && !narrowSidebar())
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
    toggleRail: fold,
    get unread() {
      return unread();
    },
    edit: (target) => openListed(keyOf(target), undefined, true),
    markUnread: (key) => {
      if (selected() === key && !inbox() && !composing() && !creating()) select("");
      if (!unread().includes(key)) unread.set([...unread(), key]);
    },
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
  keymap.bind("mod+k", () => {
    if (!creating() && !settings()) search.set(search() === null ? "" : null);
  });
  function Content() {
    return (
      <If when={!!team()}>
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
                compact={narrow()}
                wide={frame().panel === "shown"}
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
          <If when={platform.desktop && !active().length}>
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <Button
                icon="chat-plus"
                variant="ghost"
                label={t("新建聊天", "New chat")}
                onPress={compose}
              />
            </View>
          </If>
        </If>
      </If>
    );
  }
  function Overlays() {
    return (
      <If when={search() !== null && !creating() && !settings()}>
        <Search
          sidebar={sidebar}
          start={search()}
          close={() => search.set(null)}
          newSection={() => {
            api.call("section-save", {}).then(poll.refresh).catch(report);
          }}
        />
      </If>
    );
  }
  return (
    <Frame
      ids={{ root: "ds-bot-root", sidebar: "bot-sidebar-pane", drawer: "bot-mobile-drawer" }}
      layout={{
        rail,
        width: () => frame().column,
        minWidth: SIDEBAR_MIN,
        maxWidth: SIDEBAR_MAX,
        minContentWidth: MIN_CHAT,
        resize: (size) => sidebarWidth.set(size),
        fold,
        search: () => search.set(""),
        drawerOpen: () => narrowSidebar() && !settings() && (platform.desktop || !!active().length),
        setDrawer: (open) => narrowSidebar.set(open),
        inlineList: () => !showMain(),
        insetContent: true,
      }}
      SidebarBody={SidebarBody}
      Content={Content}
      Overlays={Overlays}
    />
  );
}
function ConversationPane(
  p: ChatProps & {
    wide: boolean;
    initialSettings: boolean;
    onJump: (message: MessageJump) => void;
  },
) {
  const searching = signal(false);
  const headerHeight = signal(60);
  const { api, t, details } = p;
  const page = signal<Page | undefined>(undefined), pending = signal(false);
  const history = createHistory(p, page);
  let disposed = false;
  cleanup(() => {
    disposed = true;
    revision++;
  });
  let revision = 0;
  const poll = polling(async () => {
    const before = revision;
    const result = await api.chat(p.target);
    if (before !== revision) return;
    const next = mergeHead(page(), result);
    if (
      page()?.sessionId !== next.sessionId ||
      cursorKey(page()?.cursor) !== cursorKey(next.cursor)
    ) {
      revision++;
      history.reset();
    }
    if (JSON.stringify(next) !== JSON.stringify(page())) page.set(next);
  }, 1800);
  const session = () =>
    page()?.sessionId ?? (p.target.kind === "room" ? p.target.id : (p.target.sessionId ?? ""));
  async function start() {
    if (p.readOnly || pending() || disposed) return;
    pending.set(true);

    try {
      const started = await api.start(p.target, session());
      if (disposed) return;
      if (!started?.sessionId) throw Error(t("会话未创建", "Session was not created"));
      revision++;
      history.reset();
      page.set(undefined);
      setDetails(details, false);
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
      : undefined;
  });
  const requests = computed(() => approvals(p.team, p.target, session()));
  const question = () => p.team.questions?.[session()];
  const wide = () => !p.compact && p.wide;
  function refresh() {
    void poll.refresh();
    p.refresh();
  }
  function cards() {
    return (
      <View>
        <If when={!!requests().length}>
          <Scroll style={{ maxHeight: 190 }}>
            <Each of={requests()} key={(a) => a.id}>
              {(a) => <ApprovalCard chat={p} request={a()} />}
            </Each>
          </Scroll>
        </If>
        <Each of={question() ? [question()!] : []} key={(q) => q.id}>
          {(q) => <QuestionCard chat={p} session={session()} question={q()} />}
        </Each>
      </View>
    );
  }
  return (
    <ResizablePanelGroup
      axis="horizontal"
      disabled={!wide()}
      handleClass="w-px h-full"
      handleStyle={{ backgroundColor: colors.border }}
      handleAccessibilityLabel={t("调整详情宽度", "Resize details")}
    >
      <ResizablePanel visible={!details() || wide()} minSize={wide() ? 420 : 0}>
        <View
          testID="bot-conversation-header"
          style={platform.desktop
            ? { position: "absolute", top: 0, left: 0, right: 0, zIndex: 1, pointerEvents: "box-none" }
            : { flexShrink: 0 }}
          onLayout={({ bounds }) => {
            if (bounds.size.height > 0) headerHeight.set(bounds.size.height);
          }}
        >
          <Header
            toggleDetails={() => setDetails(details, !details())}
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
          chat={p}
          headerHeight={platform.desktop ? headerHeight() : undefined}
          page={merged()}
          refresh={refresh}
          start={start}
          busy={pending() || history.loading()}
          earlier={history.load}
          historyPaused={history.paused()}
          error={poll.error()}
          pending={cards}
        />
      </ResizablePanel>
      <ResizablePanel
        visible={details()}
        minSize={wide() ? 320 : 0}
        maxSize={wide() ? 520 : undefined}
        size={wide() ? DETAIL_MIN : undefined}
      >
        <If when={details()}>
          <View testID="bot-detail-pane" style={{ flex: 1 }}>
            <Details
              chat={p}
              close={() => setDetails(details, false)}
              refresh={poll.refresh}
              start={start}
              busy={pending() || !page()}
              initialSettings={p.initialSettings}
              running={!!page()?.running}
            />
          </View>
        </If>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
function toggle(values: string[], id: string) {
  return values.includes(id) ? values.filter((x) => x !== id) : [...values, id];
}
type PendingProps = Pick<ChatProps, "report" | "team" | "api" | "t" | "refresh" | "readOnly">;
function InboxRow(
  p: PendingProps & {
    item: ReturnType<typeof pendingItems>[number];
    target?: Target;
    select: (key: string) => void;
  },
) {
  const { t } = p;
  const requests = () =>
    p.item.kind === "approval"
      ? (p.team.work?.approvals ?? []).filter((a) => a.id === p.item.ref)
      : [];
  const questions = () => {
    const q =
      p.item.kind === "question" && p.item.sessionId && p.team.questions?.[p.item.sessionId];
    return q && q.id === p.item.ref ? [q] : [];
  };
  return (
    <View style={{ gap: 6, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border }}>
      <Text style={{ color: colors.muted }}>
        {p.item.group === "decide"
          ? t("待决定", "Your call")
          : p.item.group === "fix"
            ? t("需处理", "Needs a fix")
            : t("建议", "Suggestions")}
      </Text>
      <If when={!requests().length && !questions().length}>
        <Text style={{ color: colors.text }}>
          {[p.item.kind, p.item.taskTitle, p.item.tool, p.item.text].filter(Boolean).join(" · ")}
        </Text>
      </If>
      <Each of={requests()} key={(a) => a.id}>
        {(a) => <ApprovalCard chat={p} request={a()} />}
      </Each>
      <Each of={questions()} key={(q) => q.id}>
        {(q) => <QuestionCard chat={p} session={p.item.sessionId!} question={q()} />}
      </Each>
      <If when={!!p.target} else={<Note text={t("请在电脑上处理", "Handle on the computer.")} />}>
        <Action
          id={"bot-open-" + p.item.id}
          label={t("打开会话 · ", "Open chat · ") + (p.target?.name ?? "")}
          press={() => {
            if (p.target) p.select(keyOf(p.target));
          }}
        />
      </If>
    </View>
  );
}
function QuestionCard(p: { chat: PendingProps; session: string; question: Question }) {
  const { t, api } = p.chat,
    q = p.question;
  const picked = signal<string[]>([]),
    custom = signal(""),
    busy = signal(false);
  async function answer() {
    if (busy() || p.chat.readOnly) return;
    busy.set(true);
    try {
      await api.answer(p.session, q.id, picked(), custom().trim());
      p.chat.refresh();
    } catch (e) {
      p.chat.report(e);
      busy.set(false);
    }
  }
  return (
    <Scroll style={{ maxHeight: 240 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.text }}>{q.question}</Text>
        <If when={!!q.detail}>
          <Note text={q.detail ?? ""} />
        </If>
        <Answers
          label={q.question}
          options={q.options ?? []}
          multi={!!q.multiSelect}
          selected={picked()}
          disabled={busy() || p.chat.readOnly}
          pick={(label) => picked.set(q.multiSelect ? toggle(picked(), label) : [label])}
        />
        <Input
          value={custom()}
          placeholder={t("其他回答", "Other answer")}
          onChange={(e) => custom.set(e.value)}
          style={{ ...field, color: colors.text, borderColor: colors.border }}
        />
        <Action
          id="bot-answer"
          label={t("回答", "Answer")}
          disabled={p.chat.readOnly || busy() || (!picked().length && !custom().trim())}
          press={answer}
        />
      </View>
    </Scroll>
  );
}

function ApprovalCard(p: { chat: PendingProps; request: Approval }) {
  const { t, api } = p.chat;
  const busy = signal(false);
  async function decide(choice: "allow" | "reject") {
    if (busy() || p.chat.readOnly || p.request.answerable !== true) return;
    busy.set(true);
    try {
      await api.decide(p.request.id, choice);
    } catch (e) {
      p.chat.report(e);
      busy.set(false);
    } finally {
      p.chat.refresh();
    }
  }
  return (
    <View style={{ gap: 6, padding: 8 }}>
      <Text style={{ color: colors.text }}>
        {[
          t("审批", "Approval"),
          p.chat.team.bots.find((b) => b.id === p.request.botId)?.name,
          p.request.taskTitle,
          p.request.tool,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      <Text style={{ color: colors.text }}>
        {[p.request.detail?.text, p.request.reason, p.request.detail?.code]
          .filter(Boolean)
          .join("\n")}
      </Text>
      <If
        when={p.request.answerable === true}
        else={<Note text={t("请在电脑上处理", "Answer on the computer.")} />}
      >
        <View style={row}>
          <Action
            id={"bot-reject-" + p.request.id}
            label={t("拒绝", "Reject")}
            disabled={busy() || p.chat.readOnly}
            press={() => decide("reject")}
          />
          <Action
            id={"bot-allow-" + p.request.id}
            label={t("允许一次", "Allow once")}
            disabled={busy() || p.chat.readOnly}
            press={() => decide("allow")}
          />
        </View>
      </If>
    </View>
  );
}
