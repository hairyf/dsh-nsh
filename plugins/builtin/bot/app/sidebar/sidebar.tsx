// DS-Bot e818174f1, Apache-2.0: client/sidebar.js (BotRow, RoomRow, SectionBlock, Sidebar).
import { cleanup, platform, computed, reduceMotion, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  Icon,
  Tip,
  alpha,
  colors,
  focusRing,
  isDark,
} from "../../../../../client/components/gallery-ui";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { keyOf, type Target } from "../../shared/api";
import { Avatar, noteAvatarScroll, SidebarIcon } from "../avatar/avatar";
import type { SidebarProps } from "../contracts";
import { RAIL_ITEM } from "../frame-layout";
import { RowMenu, SectionBlock } from "./sidebar-menu";
import { rowStatus, sectionEntries } from "./sidebar-data";

// DS-Bot client/styles.js (.bt-side, .bt-tile, .bt-row); compact metrics from mobile TeamList.
const ink = () => colors.text;
const active = () => colors.sidebarSelected;
const hover = () => (isDark() ? "rgba(160,160,160,.12)" : "rgba(119,119,119,.09)");
const row = { flexDirection: "row", alignItems: "center" } as const;
type ToolbarProps = Pick<SidebarProps, "rail" | "compact" | "t"> &
  Partial<Pick<SidebarProps, "openPlugins" | "pluginsOpen" | "openInbox" | "compose" | "inbox" | "count">>;
function InboxTools(p: { sidebar: ToolbarProps }) {
  // The Bot glyphs span 13 units of their 20-unit grid, versus 15 for the gallery puzzle.
  const botIcon = (name: "inbox" | "plus") => ({ size, tint }: { size: number; tint: string }) =>
    <SidebarIcon name={name} size={size + 2} tint={tint} />;
  const label = () =>
    p.sidebar.count
      ? p.sidebar.t(
          `收件箱，${p.sidebar.count} 项等你处理`,
          `Inbox, ${p.sidebar.count} waiting for you`,
        )
      : p.sidebar.t("收件箱", "Inbox");
  return (
    <>
      <Tool
        testID="bot-plugins"
        name="puzzle"
        label={p.sidebar.t("插件", "Plugins")}
        selected={p.sidebar.pluginsOpen}
        disabled={!p.sidebar.openPlugins}
        onPress={p.sidebar.openPlugins}
      />
      <View>
        <Tool
          testID="bot-inbox"
          name="mail"
          renderIcon={botIcon("inbox")}
          label={label()}
          selected={p.sidebar.inbox}
          disabled={!p.sidebar.openInbox}
          onPress={p.sidebar.openInbox}
        />
        <If when={(p.sidebar.count ?? 0) > 0}>
          <View
            style={{
              position: "absolute",
              pointerEvents: "none",
              right: -2,
              top: 0,
              borderRadius: 9,
              backgroundColor: colors.danger,
              minWidth: 14,
              paddingHorizontal: 3,
              alignItems: "center",
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: "600", color: "#fff", lineHeight: 14 }}>
              {(p.sidebar.count ?? 0) > 99 ? "99+" : String(p.sidebar.count)}
            </Text>
          </View>
        </If>
      </View>
      <Tool
        testID="bot-compose"
        name="plus"
        renderIcon={botIcon("plus")}
        label={p.sidebar.t("新建聊天", "New chat")}
        disabled={!p.sidebar.compose}
        onPress={p.sidebar.compose}
      />
    </>
  );
}
function Role(p: { text: string; tile?: boolean; compact: boolean }) {
  return (
    <View
      style={{
        maxWidth: p.tile ? "100%" : 96,
        backgroundColor: alpha(ink(), isDark() ? 0.09 : 0.06),
        paddingHorizontal: p.tile ? 7 : 6,
        paddingVertical: 1,
        borderWidth: p.tile ? 0.5 : 0,
        borderColor: alpha(ink(), 0.08),
        borderRadius: p.tile ? (p.compact ? 6 : 99) : 4,
      }}
    >
      <Text
        style={{
          fontSize: p.tile ? 11 : 12,
          lineHeight: 16,
          color: alpha(ink(), 0.6),
          numberOfLines: 1,
        }}
      >
        {p.text}
      </Text>
    </View>
  );
}
// A rail tooltip identifies the avatar; never copy the message preview into it.
function railName(title: string) {
  const name = title.replace(/\s+/g, " ").trim();
  const chars = Array.from(name);
  return chars.length > 20 ? chars.slice(0, 19).join("").trimEnd() + "…" : name;
}
function ChatRow(p: { sidebar: SidebarProps; target: Target; tile: boolean; now: number }) {
  const s = p.sidebar;
  const hovered = signal(false);
  const selected = () => s.selected === keyOf(p.target);
  const compact = () => s.compact;
  const marked = () => !!s.unread?.includes(keyOf(p.target));
  const status = computed(() => rowStatus(s, p.target, marked(), p.now));
  const pending = () => status().waiting;
  const unread = () => !selected() && (status().alert || marked());
  const preview = () => status().preview;
  const title = () =>
    p.target.name || (p.target.kind === "room" ? s.t("群聊", "Group chat") : p.target.id);
  return (
    <RowMenu sidebar={s} entry={p.target} isTile={p.tile}>
      <Button
        testID={p.tile ? "bot-main" : "bot-row-" + keyOf(p.target)}
        accessibilityLabel={[title(), p.target.role, p.target.main ? s.t("主 Bot", "Main Bot") : ""]
          .filter(Boolean)
          .join(", ")}
        tooltip={s.rail ? <Tip label={railName(title())} /> : undefined}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onPress={() => s.select(keyOf(p.target))}
        selected={selected()}
        selectedStyle={{ backgroundColor: active() }}
        hoverStyle={{ backgroundColor: selected() ? active() : hover() }}
        activeStyle={{ backgroundColor: active() }}
        focusVisibleStyle={focusRing(-2)}
        style={[
          {
            backgroundColor: "transparent",
            transitionProperty: "background-color",
            transitionDuration: reduceMotion() ? 0 : 120,
            transitionTimingFunction: "ease",
          },
          s.rail
            ? {
                ...row,
                justifyContent: "center",
                width: p.tile ? 60 : RAIL_ITEM,
                height: p.tile ? 60 : RAIL_ITEM,
                minHeight: RAIL_ITEM,
                padding: 0,
                borderRadius: 16,
              }
            : p.tile
              ? {
                  alignItems: "center",
                  gap: compact() ? 3 : 4,
                  minWidth: compact() ? 104 : 95,
                  maxWidth: "100%",
                  paddingHorizontal: compact() ? 6 : 10,
                  paddingTop: 10,
                  paddingBottom: compact() ? 8 : 4,
                  borderRadius: 16,
                }
              : {
                  ...row,
                  gap: compact() ? 10 : 8,
                  minHeight: compact() ? 52 : 54,
                  paddingVertical: compact() ? 6 : 8,
                  paddingHorizontal: compact() ? 10 : 8,
                  borderRadius: compact() ? 10 : 12,
                },
        ]}
      >
        <Avatar
          target={p.target}
          team={s.team}
          state={status().state}
          hovered={hovered()}
          live={true}
          testID={"bot-avatar-" + keyOf(p.target)}
          size={p.tile ? (compact() ? 52 : 60) : 36}
        />
        <If when={!s.rail}>
          <If
            when={p.tile}
            else={
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ ...row, gap: 6 }}>
                  <Text
                    style={{
                      fontSize: compact() ? 16 : 13,
                      lineHeight: 20,
                      color: ink(),
                      fontWeight: selected() ? "500" : "400",
                      flexShrink: 1,
                      numberOfLines: 1,
                    }}
                  >
                    {title()}
                  </Text>
                  <If when={!!p.target.role}>
                    <Role compact={compact()} text={p.target.role!} />
                  </If>
                  <If when={!!p.target.pinned}>
                    <SidebarIcon name="pin" size={12} />
                  </If>
                </View>
                <If when={!!preview()}>
                  <View style={{ ...row, gap: 4 }}>
                    <Text
                      style={{
                        flexShrink: 1,
                        fontSize: platform.desktop ? 12 : 13,
                        lineHeight: 18,
                        numberOfLines: 1,
                        fontWeight: pending() ? "500" : "400",
                        color: pending() ? colors.warn : alpha(ink(), 0.6),
                      }}
                    >
                      {preview()}
                    </Text>
                    <If when={!!status().time}>
                      <Text style={{ fontSize: 11, color: alpha(ink(), 0.46) }}>
                        {status().time}
                      </Text>
                    </If>
                  </View>
                </If>
              </View>
            }
          >
            <Text
              style={{
                fontSize: compact() ? 14 : 13,
                lineHeight: 18,
                color: ink(),
                fontWeight: "500",
                maxWidth: "100%",
                numberOfLines: 1,
              }}
            >
              {title()}
            </Text>
            <If when={!!p.target.role}>
              <Role tile compact={compact()} text={p.target.role!} />
            </If>
          </If>
        </If>
        <If when={!!unread()}>
          <View
            style={{
              ...(p.tile || s.rail ? { position: "absolute" as const, top: 8, right: 8 } : {}),
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: status().alert ? colors.warn : colors.accent,
            }}
          />
        </If>
      </Button>
    </RowMenu>
  );
}
function SidebarToolbar(props: { sidebar: ToolbarProps; openSearch?: () => void }) {
  const p = props.sidebar;
  const side = () => (p.compact ? 44 : 30);
  const topButton = () =>
    ({
      width: side(),
      height: side(),
      borderRadius: side() / 2,
      alignItems: "center",
      justifyContent: "center",
    }) as const;
  return (
    <View style={{ ...row, height: 52, paddingLeft: 10, paddingRight: 2, gap: 2 }}>
      <Text
        style={{
          flex: 1,
          fontSize: p.compact ? 18 : 14,
          fontWeight: "600",
          lineHeight: 22,
          color: ink(),
          numberOfLines: 1,
        }}
      >
        DS Bot
      </Text>
      <Button
        testID="bot-open-search"
        tooltip={<Tip label={p.t("搜索", "Search")} />}
        accessibilityLabel={p.t("搜索", "Search")}
        style={topButton()}
        hoverStyle={{ backgroundColor: hover() }}
        activeStyle={{ backgroundColor: active() }}
        disabled={!props.openSearch}
        onPress={props.openSearch}
      >
        <If when={platform.desktop} else={<SidebarIcon name="search" size={p.compact ? 20 : 16} />}>
          <Icon name="search" size={p.compact ? 20 : 16} tint={colors.text} />
        </If>
      </Button>
      <InboxTools sidebar={p} />
    </View>
  );
}

function sidebarStyle(p: Pick<ToolbarProps, "compact" | "rail">) {
  return {
    flex: 1,
    minHeight: 0,
    backgroundColor: colors.sidebar,
    // The scroll viewport must fit the entire centered hit box, not just the avatar.
    paddingHorizontal: p.rail ? 0 : p.compact ? 8 : 12,
    paddingBottom: 6,
  };
}

// No team, timers, API, keyboard listener or menu is constructed during startup.
export function StartupSidebar(p: { compact: boolean; rail: boolean; zh: boolean }) {
  const sidebar = {
    get compact() { return p.compact; },
    get rail() { return p.rail; },
    t: (zh: string, en: string) => p.zh ? zh : en,
  };
  return (
    <View style={{ ...sidebarStyle(p), flex: p.compact ? undefined : 1, flexShrink: 0 }}>
      <If when={!p.rail} else={
        <View style={{ flex: 1, alignItems: "center", justifyContent: "flex-end", paddingVertical: 8, gap: 8 }}>
          <InboxTools sidebar={sidebar} />
        </View>
      }>
        <SidebarToolbar sidebar={sidebar} />
      </If>
    </View>
  );
}

export function Sidebar(p: SidebarProps) {
  const search = p.search ?? signal<string | null>(null);
  const tiles = computed(() => {
    const primary =
      p.team?.mainBotId || p.team?.mainBotIds?.[0] || p.targets.find((x) => x.main)?.id;
    return p.targets.filter((x) => x.kind === "bot" && (x.id === primary || (p.compact && x.main)));
  });
  const rows = computed(() =>
    p.targets.filter((x) => !tiles().some((tile) => keyOf(x) === keyOf(tile))),
  );
  const sections = () => p.team?.sections ?? [];
  const grouped = computed(() => sectionEntries(sections(), rows()));
  const now = signal(Date.now());
  const minute = setInterval(() => now.set(Date.now()), 60000);
  cleanup(() => clearInterval(minute));
  return (
    <View
      style={sidebarStyle(p)}
      onKeyDown={(e) => {
        if (
          search() !== null ||
          e.defaultPrevented ||
          e.key.length !== 1 ||
          e.key === " " ||
          e.isComposing ||
          e.modifiers.platform ||
          e.modifiers.control ||
          e.modifiers.alt
        )
          return;
        search.set(e.key);
      }}
    >
      <If
        when={!p.rail}
        else={
          <View style={{ alignItems: "center", gap: 8, paddingVertical: 8 }}>
            <Each of={tiles()} key={keyOf}>
              {(item) => <ChatRow sidebar={p} target={item()} tile now={now()} />}
            </Each>
            <View testID="bot-main-divider" style={{ width: 24, height: 1, backgroundColor: alpha(ink(), 0.1) }} />
          </View>
        }
      >
        <SidebarToolbar sidebar={p} openSearch={() => search.set("")} />
      </If>
      <Scroll onScroll={noteAvatarScroll} style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            paddingTop: 2,
            paddingRight: p.rail || p.compact ? 0 : 12,
            alignItems: p.rail ? "center" : "stretch",
            paddingBottom: 8,
            gap: p.rail ? 8 : p.compact ? 0 : 3,
          }}
        >
          <If when={!p.team}>
            <Text style={{ padding: 12, fontSize: 13, color: alpha(ink(), 0.6) }}>
              {p.t("正在设置你的主 Bot…", "Setting up your Main Bot…")}
            </Text>
          </If>
          <If when={!p.rail && !!tiles().length}>
            <View
              style={{
                ...row,
                justifyContent: "center",
                flexWrap: "wrap",
                gap: 8,
                paddingTop: p.compact ? 4 : 8,
                paddingBottom: p.compact ? 10 : 14,
              }}
            >
              <Each of={tiles()} key={keyOf}>
                {(item) => <ChatRow sidebar={p} target={item()} tile now={now()} />}
              </Each>
            </View>
          </If>
          <Each of={grouped().ungrouped} key={keyOf}>
            {(item) => <ChatRow sidebar={p} target={item()} tile={false} now={now()} />}
          </Each>
          <Each of={sections()} key={(sec) => sec.id}>
            {(section) => (
              <SectionBlock
                sidebar={p}
                section={section()}
                entries={grouped().entriesBySection.get(section().id) ?? []}
              >
                <Each of={grouped().entriesBySection.get(section().id) ?? []} key={keyOf}>
                  {(item) => <ChatRow sidebar={p} target={item()} tile={false} now={now()} />}
                </Each>
              </SectionBlock>
            )}
          </Each>
        </View>
      </Scroll>
      <If when={!!p.rail}>
        <View style={{ alignItems: "center", paddingVertical: 8, gap: 8 }}>
          <Tool
            testID="bot-open-search"
            name="search"
            label={p.t("搜索", "Search")}
            onPress={() => search.set("")}
          />
          <InboxTools sidebar={p} />
        </View>
      </If>
    </View>
  );
}
