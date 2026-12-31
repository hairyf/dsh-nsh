import {
  cleanup,
  computed,
  effect,
  linkedSignal,
  reduceMotion,
  signal,
  Scroll,
  Text,
  View,
} from "nsh";
import { Button, Collapsible, Tab, Tabs } from "nsh/base";
import { segmentedLook } from "../../../../../client/components/gallery-ui/look/tabs";
import { alpha, Badge, colors, follow } from "../../../../../client/components/gallery-ui";
import { Tool, feedback } from "../../../../../client/app/features/sessions/controls";
import { Avatar, SidebarIcon } from "../avatar/avatar";
import { keyOf, type Target, type Team, type InboxItem } from "../../shared/api";
import type { Translate } from "../contracts";
import { inboxLeaving, inboxSections, inboxTrail, type InboxEntry } from "./inbox-leaving";

function fade(exiting: boolean, duration: number) {
  return {
    opacity: exiting ? 0 : 1,
    transitionProperty: "opacity",
    transitionTimingFunction: "ease-out",
    transitionDuration: reduceMotion() ? 0 : duration,
  } as const;
}
export function Inbox(p: {
  team: Team;
  t: Translate;
  compact: boolean;
  count: number;
  replies: Target[];
  open: (key: string) => void;
  close: () => void;
  items: InboxItem[];
  waiting: (rows: InboxItem[]) => ReturnType<typeof View>;
}) {
  const { t } = p;
  const tab = signal("wait"),
    who = signal({ id: "all" });
  const leaving = inboxLeaving(reduceMotion, (rows) => visible.set(rows));
  const visible = linkedSignal<InboxEntry[]>(() => leaving.update(p.items));
  cleanup(leaving.dispose);
  // Once depleted, a source stays deselected until explicitly pressed again.
  type Filtered = ReturnType<typeof inboxSections> & { selection: { id: string } };
  const view = computed<Filtered>((prev) => {
    const selection = who();
    const id = prev?.selection === selection ? prev.activeWho : selection.id;
    return { ...inboxSections(visible(), id, prev?.sources ?? []), selection };
  });
  effect(() => {
    view(); // Keep exits and depleted filters current even on the replies tab.
    leaving.schedule();
  });
  const nameOf = (id: string) =>
    p.team.bots.find((b) => b.id === id)?.name ??
    p.team.rooms?.find((r) => r.id === id)?.name ??
    id;
  const replies = computed(() =>
    p.replies.filter((t) => t.kind !== "agent").sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)),
  );
  const tabs = segmentedLook({ fill: false });
  const count = () => (tab() === "wait" ? view().sections.length : replies().length);
  return (
    <View testID="bot-inbox-view" style={{ flex: 1 }}>
      <View
        style={{
          paddingTop: 14,
          paddingBottom: 12,
          paddingHorizontal: p.compact ? 10 : 28,
          borderBottomWidth: 1,
          borderColor: colors.border,
        }}
      >
        <View
          style={{
            width: "100%",
            maxWidth: 680,
            alignSelf: "center",
            flexDirection: "row",
            alignItems: "center",
            gap: p.compact ? 6 : 16,
            flexWrap: "wrap",
          }}
        >
          <Text style={{ fontSize: 18, lineHeight: 24, fontWeight: "600", color: colors.text }}>
            {t("收件箱", "Inbox")}
          </Text>
          <Tabs
            accessibilityLabel={t("收件箱", "Inbox")}
            class={tabs.class}
            style={tabs.style}
            indicatorClass={tabs.indicatorClass}
            indicatorStyle={tabs.indicatorStyle}
          >
            <Each of={["wait", "replies"]}>
              {(id) => {
                const selected = () => tab() === id();
                const n = () => (id() === "wait" ? p.count : replies().length);
                const label = () =>
                  (id() === "wait"
                    ? t("等你处理", "Waiting for you")
                    : t("新回复", "New replies")) + (n() ? `  ${n()}` : "");
                return (
                  <Tab
                    testID={"bot-inbox-" + id()}
                    selected={selected()}
                    accessibilityLabel={label()}
                    onPress={() => tab.set(id())}
                    {...tabs.segment({ selected })}
                  >
                    <Text {...tabs.label(selected)}>{label()}</Text>
                  </Tab>
                );
              }}
            </Each>
          </Tabs>
          <View style={{ flex: 1 }} />
          <Tool
            name="close"
            testID="bot-inbox-close"
            label={t("关闭", "Close")}
            onPress={p.close}
          />
        </View>
      </View>
      <Scroll style={{ flex: 1 }}>
        <View
          style={{
            width: "100%",
            maxWidth: 680,
            alignSelf: "center",
            paddingHorizontal: p.compact ? 12 : 0,
          }}
        >
          <If
            when={!!count()}
            else={
              <View style={{ alignItems: "center", gap: 12, marginTop: 108 }}>
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 24,
                    backgroundColor: alpha(colors.text, 0.05),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <SidebarIcon name="inbox" size={24} />
                </View>
                <Text
                  style={{ color: colors.muted, fontSize: 14, lineHeight: 20, fontWeight: "500" }}
                >
                  {tab() === "wait"
                    ? t("没有等你处理的事", "Nothing waits for you")
                    : t("没有新回复", "No new replies")}
                </Text>
              </View>
            }
          >
            <If
              when={tab() === "wait"}
              else={
                <Each of={replies()} key={keyOf}>
                  {(target) => (
                    <Button
                      onPress={() => p.open(keyOf(target()))}
                      {...feedback()}
                      style={{ flexDirection: "row", alignItems: "center", padding: 12, gap: 10 }}
                    >
                      <Avatar target={target()} team={p.team} size={32} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: "600", fontSize: 14, color: colors.text }}>
                          {target().name}
                        </Text>
                        <Text style={{ fontSize: 13, numberOfLines: 2, color: colors.muted }}>
                          {target().preview}
                        </Text>
                      </View>
                    </Button>
                  )}
                </Each>
              }
            >
              <If when={view().sources.length > 1}>
                <Scroll horizontal style={{ maxHeight: 42 }}>
                  <Tabs {...tabs} accessibilityLabel={t("来源", "Source")}>
                    <Each of={["all", ...view().sources]} key={(id) => id}>
                      {(id) => {
                        const selected = () => view().activeWho === id();
                        const label = () => (id() === "all" ? t("全部", "All") : nameOf(id()));
                        return (
                          <Tab
                            selected={selected()}
                            accessibilityLabel={label()}
                            onPress={() => who.set({ id: id() })}
                            {...tabs.segment({ selected })}
                          >
                            <Text {...tabs.label(selected)}>{label()}</Text>
                          </Tab>
                        );
                      }}
                    </Each>
                  </Tabs>
                </Scroll>
              </If>
              <Each of={view().sections} key={(s) => s.group}>
                {(s) => (
                  <View>
                    <Collapsible
                      open={!s().exiting}
                      reveal
                      revealSpring={inboxTrail}
                      content={
                        <View
                          style={{ paddingTop: 16, paddingBottom: 8, ...fade(s().exiting, 200) }}
                        >
                          <Text style={{ fontSize: 13, fontWeight: "600", color: colors.muted }}>
                            {t(
                              s().group === "decide"
                                ? "等你决定"
                                : s().group === "fix"
                                  ? "需要修复"
                                  : "Bot 的建议",
                              s().title,
                            )}
                            {s().left ? `  ${s().left}` : ""}
                          </Text>
                        </View>
                      }
                    />
                    <Each of={s().rows} key={(item) => item.id}>
                      {(row) => {
                        const exiting = () => row().phase === "exiting";
                        const progress = follow(() => Number(exiting()), inboxTrail);
                        const translateY = progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0, -8],
                        });
                        const scale = progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [1, 0.986],
                        });
                        const source = () =>
                          [row().botId, row().roomId]
                            .map((id) => (id ? nameOf(id) : ""))
                            .filter(Boolean)
                            .join(" · ");
                        let height = 0;
                        return (
                          <Collapsible
                            open={!exiting()}
                            reveal
                            revealSpring={inboxTrail}
                            content={
                              <View
                                style={{
                                  ...fade(exiting(), 220),
                                  transformOrigin: "50% 0%",
                                  transform: [{ translateY }, { scale }],
                                }}
                              >
                                <If
                                  when={!!row().phase}
                                  else={
                                    <View
                                      onLayout={({ bounds }) => {
                                        if (!row().phase && bounds.size.height > 0)
                                          height = bounds.size.height;
                                      }}
                                    >
                                      {p.waiting([row()])}
                                    </View>
                                  }
                                >
                                  <View
                                    testID={"bot-inbox-handled-" + row().id}
                                    role="status"
                                    accessibilityLiveRegion="polite"
                                    style={{
                                      minHeight: height,
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: 10,
                                    }}
                                  >
                                    <Text
                                      style={{ flex: 1, color: colors.muted, numberOfLines: 1 }}
                                    >
                                      {source()}
                                    </Text>
                                    <Badge label={t("已处理", "Handled")} />
                                  </View>
                                </If>
                              </View>
                            }
                          />
                        );
                      }}
                    </Each>
                  </View>
                )}
              </Each>
            </If>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
