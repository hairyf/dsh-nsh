// Adapted from DS-Bot e818174f1, Apache-2.0. NSH controls replace the DOM.
import {
  computed,
  effect,
  linkedSignal,
  keyboardFrame,
  Scroll,
  signal,
  Text,
  untracked,
  View,
} from "nsh";
import { viewport as windowSize } from "../../../../../client/components/native/zoom";
import { Dialog } from "../../../../../client/components/native/dialog";
import { Button, Command, Input, type CommandItem } from "nsh/base";
import {
  alpha,
  backdrop,
  colors,
  commandClasses,
  isDark,
} from "../../../../../client/components/gallery-ui";
import {
  keyOf,
  type GroupSearchHit,
  type GroupSearchLine,
  type GroupSearchPage,
  type SearchHit,
  type Target,
} from "../../shared/api";
import { Avatar, SidebarIcon } from "../avatar/avatar";
import type { symbols } from "../avatar/avatar-assets";
import type { SidebarProps, ChatProps, MessageJump, Translate } from "../contracts";

const row = { flexDirection: "row", alignItems: "center" } as const;
const ink = () => (isDark() ? "#f2f2f2" : "#141414");
const muted = () => alpha(ink(), 0.58);
const panel = () =>
  ({
    width: 560,
    maxWidth: "92%",
    marginHorizontal: "auto",
    marginVertical: "auto",
    marginBottom: keyboardFrame().height ? keyboardFrame().height + 12 : "auto",
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: isDark() ? "#242424" : "#fff",
  }) as const;
const listHeight = (cap: number) =>
  Math.max(
    72,
    Math.min(cap, windowSize().height * 0.54, windowSize().height - keyboardFrame().height - 144),
  );
const hint = (e: unknown) => (e instanceof Error ? e.message : String(e));
function Empty(p: { label: string; note?: string }) {
  return (
    <View
      style={{
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: Math.min(210, listHeight(210)),
        padding: 12,
      }}
    >
      <If when={!!p.note}>
        <SidebarIcon name="search" size={22} />
      </If>
      <Text style={{ color: ink(), fontSize: 14 }}>{p.label}</Text>
      <If when={!!p.note}>
        <Text style={{ fontSize: 13, color: muted() }}>{p.note}</Text>
      </If>
    </View>
  );
}
function Clear(p: { label: string; onPress: () => void }) {
  return (
    <Button
      testID="bot-search-clear"
      accessibilityLabel={p.label}
      onPress={p.onPress}
      style={{
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: "center",
        justifyContent: "center",
      }}
      hoverStyle={{ backgroundColor: alpha(ink(), 0.07) }}
    >
      <SidebarIcon name="close" size={16} />
    </Button>
  );
}

type Result = CommandItem & {
  subtitle?: string;
  target?: Target;
  icon?: keyof typeof symbols;
  jump?: MessageJump;
  run?: () => void;
};
// client/palette.js: substring search, including hidden entries and classic sessions.
function results(s: SidebarProps, wanted: string, hits: SearchHit[], newSection: () => void) {
  const t = s.t,
    team = s.team;
  const roster = { bots: team?.bots ?? [], rooms: team?.rooms ?? [] };
  const isMainOf = (r: typeof roster, id: string) =>
    team?.mainBotId === id ||
    team?.mainBotIds?.includes(id) ||
    r.bots.some((b) => b.id === id && b.main);
  const matchesName = (...fields: (string | undefined)[]) =>
    wanted === "" || fields.some((field) => (field ?? "").toLowerCase().includes(wanted));
  const items: Result[] = [];
  const people = [
    ...roster.bots
      .filter((bot) => matchesName(bot.name, bot.role))
      .map((bot) => ({
        id: "bot:" + bot.id,
        target: { ...bot, kind: "bot" as const },
        label: bot.name,
        subtitle: [bot.role, isMainOf(roster, bot.id) ? t("主 Bot", "Main Bot") : ""]
          .filter(Boolean)
          .join(" · "),
      })),
    ...roster.rooms
      .filter((room) => matchesName(room.name))
      .map((room) => ({
        id: "room:" + room.id,
        target: { ...room, kind: "room" as const },
        label: room.name,
        subtitle: t(
          (room.members?.length ?? 0) + " 位成员",
          (room.members?.length ?? 0) + " members",
        ),
      })),
  ];
  if (people.length) items.push(...people.map((item) => ({ ...item, group: t("Bot", "Bots") })));

  // Bot-only hosts can supply an Agent roster without the classic session index.
  const sessions = typeof s.store.sessions === "function" ? s.store.sessions() : [];
  const byId = new Map(sessions.map((row) => [row.id, row]));
  const out = [];
  for (const agent of team?.agents ?? []) {
    const sids = Array.isArray(agent.sessions) ? agent.sessions : [];
    for (let order = 0; order < sids.length; order += 1) {
      const sid = sids[order];
      const row = byId.get(sid);
      const blank = row?.messageCount === 0;
      const title = !blank && row?.title ? row.title : t("新会话", "New session");
      out.push({ id: sid, agentId: agent.id, title, at: row?.updatedAt ?? 0, order });
    }
  }
  out.sort((a, b) => b.at - a.at || b.order - a.order);

  const agents = s.targets.filter((target) => target.kind === "agent");
  if (out.length) {
    for (const entry of out.filter((entry) => matchesName(entry.title, "DSH Agent"))) {
      const target = agents.find((a) => a.id === entry.agentId);
      // agent-chat accepts only agentId and returns the current session. Never
      // route a historical result to a different, writable conversation.
      if (!target || target.sessionId !== entry.id) continue;
      items.push({
        id: "agent-session:" + entry.id,
        label: entry.title,
        target,
        group: "DSH Agent",
        subtitle: "DSH Agent",
      });
    }
  } else if (matchesName("DSH Agent"))
    for (const target of agents)
      items.push({
        id: keyOf(target),
        label: "DSH Agent",
        target,
        group: "DSH Agent",
        subtitle: t("普通 dsh 会话", "Plain dsh session"),
      });
  for (const hit of hits)
    items.push({
      id: `message:${keyOf(hit.target)}:${hit.sessionId}:${hit.messageId}:${hit.role}:${hit.turn}`,
      label: hit.target.name,
      subtitle: hit.snippet,
      target: hit.target,
      jump: hit,
      group: t("消息", "Messages"),
    });
  const add = (id: string, label: string, icon: keyof typeof symbols, run: () => void) => {
    if (matchesName(label))
      items.push({ id: `cmd:${id}`, group: t("命令", "Commands"), label, icon, run });
  };
  add("new", t("新对话", "New chat"), "plus", s.compose);
  add("bot", t("创建 Bot", "Create Bot"), "plus", () => s.create("bot"));
  add("group", t("新建群聊", "Create group chat"), "users", () => s.create("room"));
  add("inbox", t("打开收件箱", "Open Inbox"), "inbox", () => {
    if (!s.inbox) s.openInbox();
  });
  add(
    "surface",
    t("切换到经典 Agent 模式", "Switch to classic Agent mode"),
    "switch",
    s.switchMode,
  );
  add("section", t("新建分组", "New section"), "folder", newSection);
  add("settings", t("设置", "Settings"), "settings", s.settings);
  return new Map(items.map((item) => [item.id, item]));
}
export function Search(p: {
  sidebar: SidebarProps;
  newSection: () => void;
  start: string | null;
  close: () => void;
}) {
  const s = p.sidebar,
    t = s.t,
    query = linkedSignal(() => p.start ?? "");
  let field: { focus: () => void } | undefined;
  const wanted = computed(() => query().trim().toLowerCase());
  const ready = computed(() => !!s.team);
  const request = computed(() => ({
    scope: s.scope,
    query: wanted(),
    enabled: p.start !== null && ready() && wanted().length >= 2,
  }));
  const hits = linkedSignal<SearchHit[]>(() => {
    request();
    return [];
  });
  const error = linkedSignal(() => {
    request();
    return "";
  });
  const busy = linkedSignal(() => request().enabled);
  const found = computed(() => results(s, wanted(), hits(), p.newSection));
  effect(() => {
    const { query: text, scope, enabled } = request();
    if (!enabled) return;
    const team = untracked(() => s.team);
    if (!team) return;
    let stale = false;
    const cancelled = () => stale || scope !== s.scope;

    const timer = setTimeout(() => {
      s.api
        .search(team, text, cancelled)
        .then((rows) => {
          if (!cancelled()) hits.set(rows);
        })
        .catch((e) => {
          if (!cancelled()) error.set(hint(e));
        })
        .finally(() => {
          if (!cancelled()) busy.set(false);
        });
    }, 140);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });
  const choose = async (id: string) => {
    const item = found().get(id),
      scope = s.scope;
    if (!item) return;
    p.close();
    if (item.run) return item.run();
    const target = item.target;
    if (!target) return;
    try {
      if (target.hidden) {
        await s.api.unhide(target.id);
        if (scope !== s.scope) return;
        s.refresh();
      }
      s.select(keyOf(target), item.jump);
    } catch (e) {
      if (scope === s.scope) s.report(e);
    }
  };
  return (
    <Dialog
      open={p.start !== null}
      animation="fade"
      onOpenChange={({ open }) => {
        if (!open) p.close();
      }}
      accessibilityLabel={t("搜索", "Search")}
      style={panel()}
      backdropStyle={backdrop()}
    >
      <Command
        testID="bot-search"
        ref={(node) => {
          field = node ?? undefined;
        }}
        query={query()}
        onQueryChange={(e) => query.set(e.query)}
        filterable={false}
        autoFocus
        items={Array.from(found().values(), ({ id, label, group }) => ({ id, label, group }))}
        onCancel={p.close}
        onSelect={(e) => void choose(e.id)}
        placeholder={t("搜索 Bot、对话和消息", "Search Bots, chats and messages")}
        searchAccessibilityLabel={t("搜索", "Search")}
        accessibilityLabel={t("结果", "Results")}
        searchBarClass={commandClasses.searchBar}
        searchBarStyle={{ height: 51, paddingHorizontal: 16, gap: 10 }}
        searchClass={commandClasses.search}
        searchStyle={{ fontSize: 15, color: ink(), placeholderColor: muted() }}
        searchPrefix={<SidebarIcon name="search" size={18} />}
        searchSuffix={
          <If when={!!query()}>
            <Clear
              label={t("清除搜索", "Clear search")}
              onPress={() => {
                query.set("");
                field?.focus();
              }}
            />
          </If>
        }
        listStyle={{ height: listHeight(402), maxHeight: listHeight(402), padding: 8 }}
        itemClass={
          isDark()
            ? "flex-row items-center focus:bg-white/10"
            : "flex-row items-center focus:bg-black/10"
        }
        itemStyle={{
          paddingLeft: 8,
          paddingRight: 10,
          paddingVertical: 6,
          borderRadius: 8,
          height: 49,
          marginBottom: 2,
          gap: 8,
        }}
        groupStyle={{
          paddingTop: 8,
          paddingBottom: 4,
          paddingHorizontal: 8,
          fontSize: 12,
          lineHeight: 16,
          color: muted(),
        }}
        empty={
          <Empty
            label={error() || (busy() ? t("搜索中…", "Searching…") : t("没有结果", "No results"))}
            note={
              busy() || error()
                ? undefined
                : t("试试 Bot 名字或消息里的词", "Try a Bot name or words from a message")
            }
          />
        }
        renderItem={(entry) => {
          const result = () => found().get(entry.id);
          return (
            <View style={{ ...row, flex: 1, minWidth: 0, gap: 8 }}>
              <If
                when={!!result()?.target}
                else={<SidebarIcon name={result()?.icon ?? "search"} size={18} />}
              >
                <Avatar target={result()!.target!} team={s.team} size={24} main={false} />
              </If>
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text style={{ fontSize: 14, lineHeight: 20, color: ink(), numberOfLines: 1 }}>
                  {entry.label}
                </Text>
                <If when={!!result()?.subtitle}>
                  <Text style={{ fontSize: 12, lineHeight: 16, color: muted(), numberOfLines: 1 }}>
                    {result()?.subtitle}
                  </Text>
                </If>
              </View>
              <If when={!!result()?.target?.hidden}>
                <Text style={{ fontSize: 11, color: muted() }}>{t("已隐藏", "Hidden")}</Text>
              </If>
            </View>
          );
        }}
      />
    </Dialog>
  );
}

// client/group-search.js: read the server ledger, retaining neighbouring lines.
const MIN_QUERY = 2;
const DEBOUNCE_MS = 220;
const SNIPPET_CHARS = 180;

const termsOf = (query: string) => [
  ...new Set(
    String(query ?? "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
  ),
];

// Every place a matched word lands, marked in the text.
function marked(text: string, terms: string[]) {
  const source = String(text ?? "");
  if (terms.length === 0) return [source];
  const pattern = new RegExp(
    `(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "giu",
  );
  return source.split(pattern);
}

// The first hit's place in a long line, kept short.
function snippetOf(text: string, terms: string[]) {
  const source = String(text ?? "");
  if (source.length <= SNIPPET_CHARS) return source;
  const lower = source.toLowerCase();
  const at = terms.reduce((best, term) => {
    const found = lower.indexOf(term);
    return found >= 0 && (best < 0 || found < best) ? found : best;
  }, -1);
  const from = Math.max(0, (at < 0 ? 0 : at) - 60);
  return `${from > 0 ? "…" : ""}${source.slice(from, from + SNIPPET_CHARS)}${from + SNIPPET_CHARS < source.length ? "…" : ""}`;
}

// client/text.js
const midnight = (value: Date) =>
  new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
const daysBefore = (date: Date, now: number) =>
  Math.round((midnight(new Date(now)) - midnight(date)) / 86400000);
function clockLabel(time: number, t: Translate, now = Date.now()) {
  const date = new Date(time);
  const days = daysBefore(date, now);
  const formatDateCached = (d: Date, _: string, options: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString(t("zh-CN", "en-US"), options);
  const stamp = date.toLocaleTimeString(t("zh-CN", "en-US"), {
    hour: "numeric",
    minute: "2-digit",
  });
  if (days === 0) return t("今天 ", "Today ") + stamp;
  if (days === 1) return t("昨天 ", "Yesterday ") + stamp;
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const day = sameYear
    ? formatDateCached(date, "wmd", { weekday: "short", month: "short", day: "numeric" })
    : formatDateCached(date, "wmdy", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
  return `${day} ${stamp}`;
}

function Line(p: {
  chat: ChatProps;
  line: GroupSearchLine;
  terms: string[];
  short?: boolean;
  context?: boolean;
}) {
  const t = p.chat.t;
  const author = () =>
    p.line.botId === undefined
      ? t("你", "You")
      : (p.chat.team.bots.find((b) => b.id === p.line.botId)?.name ??
        p.line.name ??
        t("一个 Bot", "a Bot"));
  return (
    <View style={{ gap: 3 }}>
      <View style={{ ...row, gap: 8 }}>
        <Text
          style={{ color: ink(), fontWeight: "500", fontSize: 13, numberOfLines: 1, flexShrink: 1 }}
        >
          {author()}
        </Text>
        <If when={Number.isFinite(p.line.time)}>
          <Text style={{ fontSize: 12, color: muted() }}>{clockLabel(p.line.time!, t)}</Text>
        </If>
      </View>
      <Text
        style={{
          fontSize: p.short || p.context ? 13 : 14,
          color: p.short || p.context ? muted() : ink(),
          lineHeight: p.short ? 18 : 20,
          numberOfLines: p.short ? 2 : undefined,
        }}
      >
        <Each of={marked(p.short ? snippetOf(p.line.text, p.terms) : p.line.text, p.terms)}>
          {(part, index) => (
            <Text style={{ backgroundColor: index() % 2 ? "rgba(255,183,56,.32)" : "transparent" }}>
              {part()}
            </Text>
          )}
        </Each>
      </Text>
    </View>
  );
}
export function GroupSearch(p: {
  chat: ChatProps;
  close: () => void;
  select: (jump: MessageJump) => void;
}) {
  const c = p.chat,
    t = c.t,
    query = signal("");
  const text = computed(() => query().trim());
  const request = computed(() => ({ q: text(), id: c.target.id, scope: c.scope }));
  const answer = linkedSignal<GroupSearchPage | null>(() => {
    request();
    return null;
  });
  const picked = linkedSignal<GroupSearchHit | null>(() => {
    request();
    return null;
  });
  const paging = linkedSignal(() => {
    request();
    return false;
  });
  const error = linkedSignal(() => {
    request();
    return "";
  });
  let field: { focus: () => void } | undefined,
    version = 0;

  const terms = computed(() => termsOf(query()));
  const items = () => answer()?.results ?? [];
  effect(() => {
    const { q, id, scope } = request();
    const mine = ++version;
    if (q.length < MIN_QUERY) return;
    const timer = setTimeout(() => {
      c.api
        .groupSearch(id, q)
        .then((a) => {
          if (version === mine && scope === c.scope) answer.set(a);
        })
        .catch((e) => {
          if (version === mine && scope === c.scope) error.set(hint(e));
        });
    }, DEBOUNCE_MS);
    return () => {
      version++;
      clearTimeout(timer);
    };
  });
  const more = async () => {
    if (!answer()?.hasMore || paging()) return;
    const results = items(),
      mine = version;
    const oldest = results.at(-1)?.seq;
    const page = Number.isInteger(oldest) ? { before: oldest } : { offset: results.length };
    paging.set(true);
    error.set("");
    try {
      const result = await c.api.groupSearch(c.target.id, text(), page);
      if (mine !== version) return;
      const incoming = Array.isArray(result?.results) ? result.results : [];
      const prev = answer();
      const seen = new Set(
        (prev?.results ?? []).map((hit) => hit.seq).filter((seq) => seq !== undefined),
      );
      const next = incoming.filter((hit) => hit.seq === undefined || !seen.has(hit.seq));
      answer.set({
        results: [...(prev?.results ?? []), ...next],
        hasMore: result?.hasMore === true,
      });
    } catch (e) {
      if (mine === version) error.set(hint(e));
    } finally {
      if (mine === version) paging.set(false);
    }
  };
  const placeholder = () =>
    t(`在 ${c.target.name} 里搜索消息`, `Search messages in ${c.target.name}`);
  const context = () =>
    [picked()?.before, picked()?.after].filter((line): line is GroupSearchLine => !!line);
  return (
    <Dialog
      animation="fade"
      onOpenChange={(e) => {
        if (!e.open) p.close();
      }}
      accessibilityLabel={t("搜索这个群", "Search this group")}
      style={panel()}
      backdropStyle={backdrop()}
    >
      <View
        style={{
          ...row,
          height: 51,
          paddingHorizontal: 16,
          gap: 10,
          borderBottomWidth: 1,
          borderColor: alpha(ink(), 0.09),
        }}
      >
        <SidebarIcon name="search" size={18} />
        <Input
          testID="bot-group-query"
          autoFocus
          ref={(node) => {
            field = node ?? undefined;
          }}
          value={query()}
          placeholder={placeholder()}
          accessibilityLabel={placeholder()}
          onChange={(e) => {
            picked.set(null);
            query.set(e.value);
          }}
          style={{ flex: 1, height: 44, fontSize: 15, color: ink(), placeholderColor: muted() }}
        />
        <Clear
          label={query() ? t("清除搜索", "Clear search") : t("关闭", "Close")}
          onPress={() => {
            if (!query()) return p.close();
            query.set("");
            field?.focus();
          }}
        />
      </View>
      <Scroll style={{ minHeight: Math.min(220, listHeight(420)), maxHeight: listHeight(420) }}>
        <View style={{ paddingVertical: 6, paddingHorizontal: 8 }}>
          <If
            when={!!picked()}
            else={
              <View>
                <If when={!items().length}>
                  <Empty
                    label={
                      text().length < MIN_QUERY
                        ? t("搜索这个群的消息", "Search this group’s messages")
                        : error() ||
                          (!answer()
                            ? t("搜索中…", "Searching…")
                            : t("没有找到消息", "No messages found"))
                    }
                    note={
                      text().length < MIN_QUERY
                        ? t("至少输入两个字", "Type at least two characters")
                        : answer()
                          ? t("换个词试试", "Try a different word")
                          : undefined
                    }
                  />
                </If>
                <Each of={items()}>
                  {(hit, index) => (
                    <Button
                      testID={"bot-group-hit-" + index()}
                      onPress={() => picked.set(hit())}
                      hoverStyle={{ backgroundColor: alpha(ink(), 0.06) }}
                      activeStyle={{ backgroundColor: alpha(ink(), 0.09) }}
                      style={{ paddingHorizontal: 10, paddingVertical: 9, borderRadius: 10 }}
                    >
                      <Line chat={c} line={hit()} terms={terms()} short />
                    </Button>
                  )}
                </Each>
              </View>
            }
          >
            <View style={{ padding: 10, gap: 12 }}>
              <Button
                testID="bot-group-results"
                onPress={() => picked.set(null)}
                style={{ ...row, gap: 4, alignSelf: "flex-start", paddingVertical: 4 }}
              >
                <SidebarIcon name="back" size={14} />
                <Text style={{ color: muted(), fontSize: 13 }}>
                  {t("返回结果", "Back to results")}
                </Text>
              </Button>
              <Line chat={c} line={picked()!} terms={terms()} />
              <If when={!!context().length}>
                <View
                  style={{
                    gap: 10,
                    paddingTop: 12,
                    borderTopWidth: 1,
                    borderColor: alpha(ink(), 0.09),
                  }}
                >
                  <Text style={{ fontSize: 12, color: muted() }}>
                    {t("这条消息的前后", "Around this message")}
                  </Text>
                  <Each of={context()}>
                    {(line) => <Line chat={c} line={line()} terms={terms()} context />}
                  </Each>
                </View>
              </If>
            </View>
          </If>
        </View>
      </Scroll>
      <If when={!picked() && !!items().length}>
        <View
          style={{
            ...row,
            paddingVertical: 8,
            paddingHorizontal: 16,
            gap: 6,
            borderTopWidth: 1,
            borderColor: alpha(ink(), 0.09),
          }}
        >
          <Text style={{ fontSize: 12, color: muted(), flex: 1 }}>
            {t(
              `${items().length} 条结果`,
              items().length === 1 ? "1 match" : `${items().length} matches`,
            )}
          </Text>
          <If when={!!error()}>
            <Text style={{ fontSize: 12, color: colors.danger, flexShrink: 1 }}>{error()}</Text>
          </If>
          <If when={!!answer()?.hasMore}>
            <Button
              testID="bot-group-more"
              onPress={() => void more()}
              disabled={paging()}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 8,
                backgroundColor: alpha(ink(), 0.06),
              }}
            >
              <Text style={{ color: ink(), fontSize: 13 }}>{t("加载更多", "Load more")}</Text>
            </Button>
          </If>
        </View>
      </If>
    </Dialog>
  );
}
