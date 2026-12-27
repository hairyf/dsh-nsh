import { Image, platform, signal, Text, View, cleanup, windowSize } from "nsh";
import { Button, Command, type CommandItem } from "nsh/base";
import { colors, Icon, Tip } from "../../../../client/components/gallery-ui";
import { Tool, feedback } from "../../../../client/app/features/sessions/controls";
import { fish } from "./avatar-assets";
import { Avatar, SidebarIcon } from "./avatar";
import { TitlePill } from "./title-pill";
import { RAIL_ITEM } from "./frame-layout";
import type { ChatProps, SidebarProps } from "./contracts";
import type { Target } from "../api";

export function NewMenu(p: { sidebar: Pick<SidebarProps, "t" | "rail" | "compact"> & Partial<Pick<SidebarProps, "compose">> }) {
  return (
    <Button
      testID="bot-compose"
      disabled={!p.sidebar.compose}
      accessibilityLabel={p.sidebar.t("新建聊天", "New chat")}
      tooltip={<Tip label={p.sidebar.t("新建聊天", "New chat")} />}
      onPress={p.sidebar.compose}
      {...feedback()}
      style={{
        width: p.sidebar.rail ? RAIL_ITEM : p.sidebar.compact ? 40 : 30,
        height: p.sidebar.rail ? RAIL_ITEM : p.sidebar.compact ? 40 : 30,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <SidebarIcon name="plus" size={p.sidebar.rail ? 22 : p.sidebar.compact ? 20 : 16} />
    </Button>
  );
}
export function Header(p: { chat: ChatProps; toggleDetails: () => void; search: () => void }) {
  const width = signal(windowSize().width);
  return (
    <View
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      style={{ paddingVertical: 10, alignItems: "center", pointerEvents: "box-none" }}
    >
      <If when={p.chat.compact && !platform.desktop}>
        <Button
          testID="bot-back"
          accessibilityLabel={p.chat.t("打开团队列表", "Open team list")}
          onPress={p.chat.back}
          hitSlop={8}
          {...feedback()}
          style={{ position: "absolute", left: 4, top: 8, width: 44, height: 44,
            alignItems: "center", justifyContent: "center", borderRadius: 8 }}
        >
          <Icon name="sidebar" size={20} tint={colors.muted} />
        </Button>
      </If>
      <TitlePill
        chat={p.chat}
        toggleDetails={p.toggleDetails}
        search={p.search}
        available={width()}
      />
    </View>
  );
}
export function Recipients(p: {
  team: ChatProps["team"];
  api: ChatProps["api"];
  t: ChatProps["t"];
  report: ChatProps["report"];
  select: (key: string) => void;
  initialName?: string;
  create: (kind: "bot" | "room", name: string) => void;
  close: () => void;
  compact: boolean;
}) {
  const { t } = p;
  const query = signal(p.initialName ?? ""),
    busy = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  const bots = (): Target[] =>
    p.team.bots.filter((b) => !p.team.readOnly || !b.hidden).map((b) => ({ ...b, kind: "bot" }));
  const options = (): CommandItem[] => {
    // DS-Bot client/new-chat.js. Group selection continues in create-room.
    const wanted = query().trim().toLowerCase();
    const matches = bots().filter(
      (bot) =>
        wanted === "" ||
        bot.name.toLowerCase().includes(wanted) ||
        (bot.role ?? "").toLowerCase().includes(wanted),
    );
    const exact = bots().some((bot) => bot.name.toLowerCase() === wanted);
    const items: CommandItem[] = [];
    if (wanted === "" && !p.team.readOnly) {
      items.push(
        { id: "new", label: t("新建 Bot", "Create new Bot") },
        { id: "group", label: t("新建群聊", "Create group chat") },
      );
      if (!p.team.agents?.length)
        items.push({ id: "agent", label: t("添加 DSH Agent", "Add DSH Agent"), disabled: busy() });
    }
    for (const bot of matches) items.push({ id: "bot:" + bot.id, label: bot.name });
    if (wanted !== "" && !p.team.readOnly && !exact)
      items.push({
        id: "new",
        label: t("新建 Bot", "Create new Bot") + " “" + query().trim() + "”",
      });
    return items;
  };
  async function choose(id: string) {
    if (busy() || closed) return;
    if (id === "new" || id === "group")
      return p.create(id === "new" ? "bot" : "room", query().trim());
    if (id !== "agent" && !bots().find((b) => "bot:" + b.id === id)?.hidden) return p.select(id);
    busy.set(true);
    try {
      if (id !== "agent") {
        await p.api.unhide(id.slice(4));
        if (!closed) p.select(id);
        return;
      }
      const agent = await p.api.addAgent();
      if (!agent?.id) throw Error(t("未返回 Agent ID", "Missing agent ID"));
      if (!closed) p.select("agent:" + agent.id);
    } catch (e) {
      if (!closed) {
        busy.set(false);
        p.report(e);
      }
    }
  }
  return (
    <View style={{ flex: 1 }}>
      <Command
        testID="bot-recipient"
        style={{ flexShrink: 1 }}
        autoFocus
        searchable
        filterable={false}
        items={options()}
        query={query()}
        onQueryChange={(e) => query.set(e.query)}
        onSelect={(e) => choose(e.id)}
        onCancel={p.close}
        placeholder={t("和谁聊…", "Who to chat with…")}
        searchAccessibilityLabel={t("收件人", "Recipients")}
        searchPrefix={
          <Text style={{ fontSize: 14, color: colors.muted }}>{t("发给：", "To:")}</Text>
        }
        searchSuffix={
          <Tool
            testID="bot-compose-close"
            name="close"
            label={t("关闭", "Close")}
            onPress={p.close}
          />
        }
        searchBarStyle={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: 48,
          paddingHorizontal: 12,
          borderBottomWidth: 1,
          borderColor: colors.border,
        }}
        searchStyle={{ flex: 1, fontSize: 14, color: colors.text }}
        listStyle={{
          marginHorizontal: p.compact ? 12 : 32,
          marginTop: 4,
          maxWidth: 550,
          maxHeight: Math.min(420, windowSize().height * 0.6),
          backgroundColor: colors.surface,
          padding: 6,
          borderWidth: 0.5,
          borderColor: colors.border,
          borderRadius: 12,
        }}
        itemClass="rounded-lg focus:bg-black/5 dark:focus:bg-white/10"
        itemStyle={{ paddingHorizontal: 8, paddingVertical: 7, minHeight: p.compact ? 44 : 36 }}
        empty={
          <Text style={{ padding: 12, color: colors.muted }}>{t("无匹配项", "No matches")}</Text>
        }
        renderItem={(entry) => (
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <If
              when={entry.id.startsWith("bot:")}
              else={
                <View style={{ width: 22, alignItems: "center" }}>
                  <If
                    when={entry.id === "agent"}
                    else={<SidebarIcon name={entry.id === "group" ? "users" : "plus"} size={16} />}
                  >
                    <Image
                      src={
                        "data:image/svg+xml," +
                        encodeURIComponent(fish.replace("COLOR", colors.text))
                      }
                      style={{ width: 16, height: 12 }}
                    />
                  </If>
                </View>
              }
            >
              <Each of={bots().filter((b) => "bot:" + b.id === entry.id)} key={(b) => b.id}>
                {(b) => <Avatar target={b()} team={p.team} size={22} />}
              </Each>
            </If>
            <Text
              style={{
                flex: 1,
                fontSize: 13,
                lineHeight: 18,
                color: colors.text,
                numberOfLines: 1,
              }}
            >
              {entry.label}
            </Text>
          </View>
        )}
      />
    </View>
  );
}
