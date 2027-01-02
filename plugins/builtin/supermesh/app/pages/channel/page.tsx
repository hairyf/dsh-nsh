import { reportFailure } from "../../failure";
/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/page.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import { getApiSupermeshChannel, getApiSupermeshMainAgent, postApiSupermeshChannel } from "../../apis";
import type { GetApiSupermeshChannelResponse } from "../../apis/index.type";
import { InlineChoiceMenu } from "../../components/inline-choice-menu";
import { Button, colors, Input, inputLook, Press, smColor } from "../../components/primitives";
import { type ChannelCategory, channelKindOf, channelKinds, CHANNELS } from "../../config/channels";
import { keys } from "../../config/query-keys";
import { useDshContext } from "../../hooks/use-dsh-context";
import { useActions } from "../../hooks/use-store";
import { useTranslation } from "../../hooks/use-translation";
import type { OverviewChannelKind } from "../../types";
import type { ChatPlatformId } from "../../types/chat";
import { Card } from "./components/card";

type ChannelItem = GetApiSupermeshChannelResponse[number];

function isChatPlatformId(id: string): id is ChatPlatformId {
  return id === "feishu" || id === "qq" || id === "wechat";
}

interface CardEntry {
  key: string;
  kind: OverviewChannelKind;
  channelId: string;
  channel?: ChannelItem;
  mainAgentName: string | null;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

export function Channel() {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const compact = () => ctx.compact() || ctx.contentWidth() < 880;
  const client = useQueryClient();
  const { openChannel } = useActions();

  const channelsQuery = createQuery(() => ({
    queryKey: keys.channel,
    queryFn: () => getApiSupermeshChannel(),
  }));
  const mainAgentsQuery = createQuery(() => ({
    queryKey: keys.mainAgent,
    queryFn: () => getApiSupermeshMainAgent(),
  }));

  const mainAgents = () => mainAgentsQuery.data ?? [];
  const hasMultiAgents = () => mainAgents().length >= 2;

  const agentFilter = signal<string>("all");
  const creating = signal(false);
  const selectedPlatform = signal<ChatPlatformId | null>(null);
  const instanceName = signal("");
  const targetMainAgentId = signal<string>("");

  const createMut = createMutation(() => ({
    mutationFn: (body: { platform: ChatPlatformId; name?: string; mainAgentId: string }) => postApiSupermeshChannel(body),
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: keys.channel, exact: true }),
      client.invalidateQueries({ queryKey: keys.mainAgent, exact: true }),
      client.invalidateQueries({ queryKey: keys.chatRooms() }),
    ]),
  }));

  const channelList = () => channelsQuery.data ?? [];
  const availablePlatforms = (): ChatPlatformId[] => {
    const dynamicPlatforms: ChatPlatformId[] = [];
    for (const item of channelList()) {
      if (item.category === "chat" && item.supportsMultiInstance && isChatPlatformId(item.kind) && !dynamicPlatforms.includes(item.kind)) {
        dynamicPlatforms.push(item.kind);
      }
    }
    return dynamicPlatforms.length > 0
      ? dynamicPlatforms
      : channelKinds.filter((kind): kind is ChatPlatformId => CHANNELS[kind].category === "chat" && isChatPlatformId(kind));
  };

  const platform = (): ChatPlatformId => {
    const sel = selectedPlatform();
    const list = availablePlatforms();
    return sel && list.includes(sel) ? sel : (list[0] ?? "feishu");
  };

  const effectiveTargetAgent = () => {
    const list = mainAgents();
    return list.find(agent => agent.id === targetMainAgentId())?.id
      ?? list.find(a => !a.isDefault)?.id
      ?? list[0]?.id
      ?? "default";
  };

  const handleCreate = () => {
    if (createMut.isPending) return;
    const name = instanceName().trim();
    createMut.mutate(
      {
        platform: platform(),
        mainAgentId: effectiveTargetAgent(),
        ...(name ? { name } : {}),
      },
      {
        onSuccess: (created) => {
          instanceName.set("");
          creating.set(false);
          if (created?.channel?.id) openChannel(created.channel.id);
        },
        onError: (err: unknown) => reportFailure(err instanceof Error ? err.message : t("channelSaveFailed")),
      },
    );
  };

  const entriesByCategory = (category: ChannelCategory): CardEntry[] => {
    const list = channelList();
    if (list.length === 0) {
      return channelKinds
        .filter(kind => CHANNELS[kind].category === category)
        .map(kind => ({
          key: kind,
          kind,
          channelId: kind,
          channel: undefined,
          mainAgentName: null,
        }));
    }
    const agentNameById = new Map(mainAgents().map(agent => [agent.id, agent.name]));
    return list
      .filter((item) => {
        if (item.category !== category) return false;
        if (category === "git" || !hasMultiAgents() || agentFilter() === "all") return true;
        return (item.mainAgentId ?? "default") === agentFilter();
      })
      .map(item => ({
        key: item.id,
        kind: item.kind ?? channelKindOf(item.id),
        channelId: item.id,
        channel: item,
        mainAgentName: hasMultiAgents() && category !== "git"
          ? (agentNameById.get(item.mainAgentId ?? "default") ?? null)
          : null,
      }));
  };

  const chatEntries = () => entriesByCategory("chat");
  const gitEntries = () => entriesByCategory("git");
  const botEntries = () => entriesByCategory("bot");
  const loadError = () =>
    channelsQuery.error instanceof Error
      ? channelsQuery.error
      : channelsQuery.error
        ? new Error(String(channelsQuery.error))
        : null;

  const columns = (max: number) => Math.min(max, ctx.contentWidth() >= 880 ? 3 : ctx.contentWidth() >= 500 ? 2 : 1);
  const renderCardRow = (entries: () => CardEntry[], max: number) => (
    <View style={{ gap: 16 }}>
      <Each of={chunk(entries(), columns(max))} key={row => row.map(e => e.key).join("|")}>
        {row => (
          <View style={{ flexDirection: columns(max) === 1 ? "column" : "row", gap: 16, alignItems: "stretch" }}>
            <Each of={row()} key={entry => entry.key}>
              {entry => (
                <Card
                  kind={entry().kind}
                  channelId={entry().channelId}
                  mainAgentName={entry().mainAgentName}
                  channel={entry().channel}
                  isLoading={channelsQuery.isLoading}
                  error={loadError()}
                />
              )}
            </Each>
            <If when={row().length < columns(max)}>
              <Each of={Array.from({ length: columns(max) - row().length }, (_, i) => i)} key={i => String(i)}>
                {() => <View style={{ flex: 1, minWidth: 0 }} />}
              </Each>
            </If>
          </View>
        )}
      </Each>
    </View>
  );

  return (
    <View style={{ gap: 20, paddingBottom: 40, minWidth: 0 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <View style={{ gap: 6, flex: 1, minWidth: 200 }}>
          <Text style={{ fontSize: 16, fontWeight: "600", color: colors.text }}>{t("tabChannels")}</Text>
          <Text style={{ fontSize: 13, lineHeight: 20, color: colors.muted }}>{t("channelDescription")}</Text>
        </View>
        <If when={hasMultiAgents() && availablePlatforms().length > 0}>
          <Button
            size="small"
            variant="secondary"
            icon={creating() ? "close" : "plus"}
            label={t(creating() ? "settingCancel" : "channelAddInstance")}
            onPress={() => creating.set(!creating())}
          />
        </If>
      </View>

      <If when={hasMultiAgents()}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Press
            hoverStyle={{ backgroundColor: colors.raised }}
            onPress={() => agentFilter.set("all")}
            style={{
              borderRadius: 8,
              borderWidth: 1,
              borderColor: agentFilter() === "all" ? smColor("blue") : colors.border,
              backgroundColor: agentFilter() === "all" ? colors.well : "transparent",
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}
          >
            <Text style={{
              fontSize: 12,
              fontWeight: agentFilter() === "all" ? "500" : "400",
              color: agentFilter() === "all" ? colors.text : colors.muted,
            }}>
              {t("channelFilterAllMainAgents")}
            </Text>
          </Press>
          <Each of={mainAgents()} key={a => a.id}>
            {agent => {
              const active = () => agentFilter() === agent().id;
              return (
                <Press
                  hoverStyle={{ backgroundColor: colors.raised }}
                  onPress={() => agentFilter.set(agent().id)}
                  style={{
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: active() ? smColor("blue") : colors.border,
                    backgroundColor: active() ? colors.well : "transparent",
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                  }}
                >
                  <Text style={{
                    fontSize: 12,
                    fontWeight: active() ? "500" : "400",
                    color: active() ? colors.text : colors.muted,
                  }}>
                    {agent().name}
                  </Text>
                </Press>
              );
            }}
          </Each>
        </View>
      </If>

      <If when={creating() && hasMultiAgents() && availablePlatforms().length > 0}>
        <View
          style={{
            gap: 12,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.raised,
            padding: 16,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>
            {t("channelAddInstanceTitle")}
          </Text>
          <View style={{ flexDirection: ctx.contentWidth() < 600 ? "column" : "row", gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelAddInstancePlatform")}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                <Each of={availablePlatforms()} key={p => p}>
                  {item => {
                    const active = () => platform() === item();
                    return (
                      <Press hoverStyle={{ backgroundColor: colors.surface }}
                        onPress={() => selectedPlatform.set(item())}
                        style={{
                          flex: 1,
                          minWidth: 56,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: active() ? smColor("blue") : colors.border,
                          backgroundColor: active() ? colors.surface : "transparent",
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          alignItems: "center",
                        }}
                      >
                        <Text style={{
                          fontSize: 12,
                          fontWeight: active() ? "500" : "400",
                          color: active() ? colors.text : colors.muted,
                        }}>
                          {t(CHANNELS[item()].label)}
                        </Text>
                      </Press>
                    );
                  }}
                </Each>
              </View>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelAddInstanceMainAgent")}</Text>
              <InlineChoiceMenu
                label={t("channelAddInstanceMainAgent")}
                value={effectiveTargetAgent()}
                options={mainAgents().map(agent => ({ id: agent.id, label: agent.name }))}
                disabled={createMut.isPending}
                onChange={next => targetMainAgentId.set(next)}
              />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelAddInstanceName")}</Text>
              <Input
                {...inputLook()}
                value={instanceName()}
                maxLength={80}
                placeholder={t("channelAddInstanceNamePlaceholder")}
                style={[inputLook().style, { fontSize: 12, height: 32 }]}
                onChange={({ value }) => instanceName.set(value)}
              />
            </View>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button size="small" variant="ghost" label={t("settingCancel")} onPress={() => creating.set(false)} />
            <Button
              size="small"
              variant="primary"
              busy={createMut.isPending}
              disabled={createMut.isPending}
              label={t(createMut.isPending ? "channelSaving" : "channelAddInstanceCreate")}
              onPress={handleCreate}
            />
          </View>
        </View>
      </If>

      <View style={{ gap: 24, minWidth: 0 }}>
        {/* Row 1: 聊天渠道 (3 equal cards on desktop) */}
        <If when={chatEntries().length > 0}>
          <View style={{ gap: 10, minWidth: 0 }}>
            <Text style={{ fontSize: 12, fontWeight: "500", letterSpacing: 0.3, color: colors.muted }}>
              {t("channelCategoryChat")}
            </Text>
            {renderCardRow(chatEntries, 3)}
          </View>
        </If>

        {/* Row 2: Left (flex: 2) 代码托管 (2 equal cards) + Right (flex: 1) 原生机器人 (1 card) */}
        <If when={gitEntries().length > 0 || botEntries().length > 0}>
          <View style={{ flexDirection: compact() ? "column" : "row", gap: 16, alignItems: "stretch", minWidth: 0 }}>
            <If when={gitEntries().length > 0}>
              <View style={{ flex: compact() ? undefined : 2, minWidth: 0, gap: 10 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", letterSpacing: 0.3, color: colors.muted }}>
                  {t("channelCategoryGit")}
                </Text>
                {renderCardRow(gitEntries, 2)}
              </View>
            </If>
            <If when={botEntries().length > 0}>
              <View style={{ flex: compact() ? undefined : 1, minWidth: 0, gap: 10 }}>
                <Text style={{ fontSize: 12, fontWeight: "500", letterSpacing: 0.3, color: colors.muted }}>
                  {t("channelCategoryBot")}
                </Text>
                {renderCardRow(botEntries, 1)}
              </View>
            </If>
          </View>
        </If>
      </View>

      <Text style={{ fontSize: 12, lineHeight: 20, color: colors.faint }}>
        {t("channelSingleAccount")}
      </Text>
    </View>
  );
}
