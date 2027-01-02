/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/panel.tsx */
import { platform, Scroll, Text, View } from "nsh";
import { pageTop } from "../../../../client/app/pages/layout";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshMainAgent,
  getApiSupermeshProject,
  getApiSupermeshProcessing,
  isTransientApiError,
  getApiSupermeshSetting,
  patchApiSupermeshSetting,
  putApiSupermeshProjectIdSession,
  putApiSupermeshSessionOrchestrator,
} from "./apis";
import {
  Button,
  Tag,
  colors,
  DropdownButton,
  Menu,
  MenuAction,
  menuPopup,
  Segmented,
  smColor,
  SmSwitch,
} from "./components/primitives";
import { keys } from "./config/query-keys";
import { useDshContext } from "./hooks/use-dsh-context";
import { useActions, useStore } from "./hooks/use-store";
import { useTranslation } from "./hooks/use-translation";
import { Activity } from "./pages/activity/page";
import { ChannelDetail } from "./pages/channel/detail/page";
import { Channel } from "./pages/channel/page";
import { Overview } from "./pages/overview/page";
import { ResultPage } from "./pages/result/page";
import { Setting } from "./pages/setting/page";
import { TicketDetail } from "./pages/ticket/detail/page";
import { Ticket } from "./pages/ticket/page";
import { TriggerDetail } from "./pages/trigger/detail/page";
import type { Page, TabKind } from "./store";

const TABS = [
  { kind: "overview", label: "tabOverview" },
  { kind: "ticket", label: "tabTickets" },
  { kind: "activity", label: "tabActivity" },
  { kind: "channel", label: "tabChannels" },
  { kind: "setting", label: "tabSettings" },
] as const;

function tabOf(page: Page): TabKind {
  if (page === "ticket" || page === "ticket/detail" || page === "result/detail")
    return "ticket";
  if (page === "activity" || page === "chat" || page === "trigger" || page === "trigger/detail")
    return "activity";
  if (page === "channel" || page === "channel/detail")
    return "channel";
  if (page === "setting")
    return "setting";
  return "overview";
}

export function Panel(props: { onContentWidth: (width: number) => void }) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const client = useQueryClient();

  const refreshSession = (queryKey: typeof keys.mainAgent | typeof keys.project) => Promise.all([
    client.invalidateQueries({ queryKey, exact: true }),
    client.invalidateQueries({ queryKey: keys.sessionRole }),
    client.invalidateQueries({ queryKey: keys.node }),
    client.invalidateQueries({ queryKey: keys.status }),
  ]);

  const opening = createMutation(() => ({
    mutationFn: async (input: { mainAgentId?: string; role?: "reception" | "orchestrator" }) => {
      const navigation = ctx.layout.beginNavigation();
      const result = await putApiSupermeshSessionOrchestrator(input ?? {});
      if (!result || typeof result.sessionId !== "string" || !result.sessionId.trim()) {
        throw new Error(
          result && "message" in result && typeof (result as any).message === "string"
            ? (result as any).message
            : t("openOrchestratorSessionFailed"),
        );
      }
      if (!navigation.aborted) ctx.uiWorkspace.openSession(result.sessionId);
    },
    onSettled: () => refreshSession(keys.mainAgent),
  }));

  const openingManager = createMutation(() => ({
    mutationFn: async (projectId: string) => {
      const navigation = ctx.layout.beginNavigation();
      const result = await putApiSupermeshProjectIdSession({ id: encodeURIComponent(projectId) });
      if (!result || typeof result.sessionId !== "string" || !result.sessionId.trim()) {
        throw new Error(
          result && "message" in result && typeof (result as any).message === "string"
            ? (result as any).message
            : t("openManagerSessionFailed"),
        );
      }
      if (!navigation.aborted) ctx.uiWorkspace.openSession(result.sessionId);
    },
    onSettled: () => refreshSession(keys.project),
  }));

  const processing = createQuery(() => ({
    queryKey: keys.processing,
    queryFn: () => getApiSupermeshProcessing(),
    refetchInterval: 15_000,
  }));
  const mainAgents = createQuery(() => ({
    queryKey: keys.mainAgent,
    queryFn: () => getApiSupermeshMainAgent(),
  }));
  const projects = createQuery(() => ({
    queryKey: keys.project,
    queryFn: () => getApiSupermeshProject(),
  }));
  const settings = createQuery(() => ({
    queryKey: keys.setting,
    queryFn: () => getApiSupermeshSetting(),
  }));

  const reconnecting = () =>
    [settings, mainAgents, projects].some((query) => isTransientApiError(query.error));
  const retryQueries = () => {
    void settings.refetch();
    void mainAgents.refetch();
    void projects.refetch();
  };
  const togglePush = createMutation(() => ({
    mutationFn: (inboxPush: boolean) => patchApiSupermeshSetting({ inboxPush }),
    onSettled: () => client.invalidateQueries({ queryKey: keys.setting }),
  }));

  const activeMainAgents = () => (mainAgents.data ?? []).filter(agent => agent.enabled);
  const mainSessionItems = () => {
    const list = activeMainAgents();
    if (list.length > 1) {
      return list.flatMap(agent => [
        { id: `${agent.id}:reception`, label: `${agent.name} · ${t("sessionRoleReception")}` },
        { id: `${agent.id}:orchestrator`, label: `${agent.name} · ${t("sessionRoleOrchestrator")}` },
      ]);
    }
    return [
      { id: "default:reception", label: t("openReceptionSession") },
      { id: "default:orchestrator", label: t("openOrchestratorSession") },
    ];
  };

  const availableProjects = () => [...(projects.data ?? [])]
    .filter(project => project.available !== false)
    .sort((left, right) => Number(Boolean(right.enabled)) - Number(Boolean(left.enabled)) || left.name.localeCompare(right.name));

  const page = () => useStore(s => s.navigation.page);
  const compact = () => ctx.compact();
  const { go: navigate } = useActions();
  const tab = () => tabOf(page());
  const tabOptions = () => TABS.map(item => ({ value: item.kind, label: t(item.label) }));

  return (
    <Scroll
      testID="supermesh-panel"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 1200,
          alignSelf: "center",
          paddingHorizontal: compact() ? 16 : 36,
          paddingTop: pageTop(compact() ? 16 : 28),
          paddingBottom: 64,
          gap: 20,
        }}
      >
        <View style={{ gap: 16 }}>
          <View style={{ gap: 2 }}>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: platform.desktop ? "center" : "flex-start",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <View style={{ minWidth: 0, gap: 2 }}>
                <Text
                  style={{
                    fontSize: compact() ? 20 : 22,
                    fontWeight: "700",
                    letterSpacing: -0.4,
                    color: colors.text,
                  }}
                >
                  {t("title")}
                </Text>
                <If when={!platform.desktop}>
                  <Text style={{ fontSize: 13, color: colors.muted }}>{t("desc")}</Text>
                </If>
              </View>
              <View
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}
              >
                <If when={processing.data?.paused}>
                  <Tag tone="warn">{t("processingPausedTag")}</Tag>
                </If>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 13, color: colors.muted }}>{t("inboxPush")}</Text>
                  <SmSwitch
                    checked={settings.data?.inboxPush ?? true}
                    disabled={!settings.data || togglePush.isPending}
                    label={t("inboxPush")}
                    onChange={(inboxPush) => togglePush.mutate(inboxPush)}
                  />
                </View>
                <Menu
                  margin={8}
                  offset={4}
                  {...menuPopup()}
                  trigger={
                    <DropdownButton
                      size="small"
                      variant="secondary"
                      disabled={opening.isPending}
                      label={t("openOrchestratorSession")}
                    />
                  }
                >
                  <If when={mainAgents.isPending}>
                    <MenuAction label={t("commonLoading")} disabled onSelect={() => {}} />
                  </If>
                  <If when={!!mainAgents.error}>
                    <MenuAction
                      label={String(mainAgents.error?.message)}
                      disabled
                      onSelect={() => {}}
                    />
                    <MenuAction
                      label={t("commonRefresh")}
                      onSelect={() => {
                        void mainAgents.refetch();
                      }}
                    />
                  </If>
                  <Each
                    of={mainAgents.isPending || mainAgents.error ? [] : mainSessionItems()}
                    key={(i) => i.id}
                  >
                    {(item) => (
                      <MenuAction
                        label={item().label}
                        onSelect={() => {
                          const id = item().id;
                          const idx = id.lastIndexOf(":");
                          const agentId = idx > 0 ? id.slice(0, idx) : undefined;
                          const role = (idx > 0 ? id.slice(idx + 1) : "orchestrator") as
                            | "reception"
                            | "orchestrator";
                          opening.mutate({
                            ...(agentId && agentId !== "default" ? { mainAgentId: agentId } : {}),
                            role,
                          });
                        }}
                      />
                    )}
                  </Each>
                </Menu>
                <Menu
                  margin={8}
                  offset={4}
                  {...menuPopup()}
                  trigger={
                    <DropdownButton
                      size="small"
                      variant="secondary"
                      disabled={openingManager.isPending}
                      label={t("openManagerSession")}
                    />
                  }
                >
                  <If
                    when={!projects.isPending}
                    else={
                      <MenuAction
                        label={t("openManagerSessionLoading")}
                        disabled
                        onSelect={() => {}}
                      />
                    }
                  >
                    <If
                      when={!projects.error}
                      else={
                        <>
                          <MenuAction
                            label={String(projects.error?.message)}
                            disabled
                            onSelect={() => {}}
                          />
                          <MenuAction
                            label={t("commonRefresh")}
                            onSelect={() => {
                              void projects.refetch();
                            }}
                          />
                        </>
                      }
                    >
                      <If
                        when={availableProjects().length > 0}
                        else={
                          <MenuAction
                            label={t("openManagerSessionEmpty")}
                            disabled
                            onSelect={() => {}}
                          />
                        }
                      >
                        <Each of={availableProjects()} key={(p) => p.id}>
                          {(p) => (
                            <MenuAction
                              label={p().name}
                              onSelect={() => openingManager.mutate(p().id)}
                            />
                          )}
                        </Each>
                      </If>
                    </If>
                  </If>
                </Menu>
              </View>
            </View>
            <If when={platform.desktop}>
              <Text style={{ fontSize: 13, color: colors.muted }}>{t("desc")}</Text>
            </If>
          </View>
          <Segmented
            size="small"
            options={tabOptions()}
            value={tab()}
            onChange={next => navigate(next)}
          />
        </View>

        <View onLayout={({ bounds }) => props.onContentWidth(bounds.size.width)} style={{ gap: 16, minWidth: 0 }}>
          <If when={!!opening.error}><Text style={{ fontSize: 12, color: smColor("red") }}>{String((opening.error as any)?.message ?? opening.error)}</Text></If>
          <If when={!!openingManager.error}><Text style={{ fontSize: 12, color: smColor("red") }}>{String((openingManager.error as any)?.message ?? openingManager.error)}</Text></If>
          <If when={reconnecting()}>
            <View class="flex-row flex-wrap items-center justify-between gap-3">
              <Text class="text-sm text-muted-foreground">{t("serviceReloading")}</Text>
              <Button
                variant="secondary"
                size="small"
                label={t("serviceRetry")}
                onPress={retryQueries}
              />
            </View>
          </If>
          <If when={!!settings.error && !reconnecting()}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>
              {String((settings.error as any)?.message ?? settings.error)}
            </Text>
          </If>
          <If when={!!togglePush.error}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>{t("inboxPushFailed")}</Text>
          </If>

          <If when={page() === "overview"}><Overview /></If>
          <If when={page() === "ticket"}><Ticket /></If>
          <If when={page() === "ticket/detail"}><TicketDetail /></If>
          <If when={page() === "result/detail"}><ResultPage /></If>
          <If when={page() === "activity" || page() === "chat" || page() === "trigger"}><Activity /></If>
          <If when={page() === "trigger/detail"}><TriggerDetail /></If>
          <If when={page() === "channel"}><Channel /></If>
          <If when={page() === "channel/detail"}><ChannelDetail /></If>
          <If when={page() === "setting"}><Setting /></If>
        </View>
      </View>
    </Scroll>
  );
}
