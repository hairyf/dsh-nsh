import { Slot } from "../../../inject/slots";
import { agentTab, workspaceSlots } from "../../../inject/workspace";
import { getWorkspaceProvider } from "../../../inject/app";
import {
  cleanup,
  computed,
  createAnimatedValue,
  Easing,
  effect,
  linkedSignal,
  platform,
  reduceMotion,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  windowSize,
  type JSX,
  type ViewRef,
} from "nsh";
import { Button, Popover } from "nsh/base";
import {
  alpha,
  Button as ActionButton,
  colors,
  Icon,
  popupSurface,
  type IconName,
} from "../../../components/gallery-ui";
import { modalEscape } from "../../../components/native/modal-escape";
import type { DshStore } from "../../../shared/app-store";
import type { DetailLayout, WorkspaceTab } from "../../shell/detail-layout";
import { chrome } from "../../config/layout";
import { translator } from "../../pages/layout";
import type { WorkspaceProviderController } from "../../../inject/app-types";
import { isSshPath, workspacePath } from "../ssh-workspace/active";
import { Stats } from "../review/parts";
import { GlassKey, titleBarHeight } from "../../shell/chrome";
import { Tool } from "../sessions/controls";
import { note, row } from "./parts";
import { AgentStatus } from "./agent-status";
import { projectTurns } from "./session-data";

type Activity = { title: string; status: string; select?: () => void };
function ActivityGroup(p: {
  store: DshStore;
  kind: string;
  title: string;
  icon: IconName;
  entries: Activity[];
  showAll: () => void;
  allLabel: string;
}) {
  const expanded = signal(false);
  const running = computed(() => p.entries.filter((entry) => entry.status === "running"));
  const shown = computed(() =>
    expanded()
      ? p.entries
      : p.icon === "person"
        ? p.entries.slice(0, Math.max(5, running().length))
        : running(),
  );
  const hover = () => ({ backgroundColor: alpha(colors.text, 0.065) });
  let group: ViewRef | undefined;
  return (
    <View
      testID={"overview-group-" + p.icon}
      ref={(node) => {
        group = node;
      }}
      style={{ borderTopWidth: 0.5, borderTopColor: colors.line, marginTop: 4, paddingTop: 4 }}
    >
      <Button
        disabled={!p.entries.length}
        accessibilityLabel={p.title}
        accessibilityState={{ expanded: expanded() }}
        onPress={() => {
          if (!reduceMotion()) group?.animateLayout({ type: "easeInEaseOut", duration: 160 });
          expanded.update((v) => !v);
        }}
        style={{ ...row, height: 32, paddingHorizontal: 9, gap: 7, borderRadius: 7 }}
        hoverStyle={hover()}
      >
        <Text
          style={{ ...note(), fontWeight: "600", color: expanded() ? colors.text : colors.muted }}
        >
          {p.title}
        </Text>
        <View
          style={{
            paddingHorizontal: 6,
            borderRadius: 9,
            backgroundColor: alpha(colors.text, 0.075),
          }}
        >
          <Text style={{ ...note(), fontSize: 11, fontWeight: "600" }}>{p.entries.length}</Text>
        </View>
        <Slot
          name="conversation.session.panel.section.actions"
          store={p.store}
          entryKey={p.kind}
          owner={{ kind: p.kind, showAll: p.showAll }}
        />
        <If when={p.entries.length}>
          <Icon name={expanded() ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />
        </If>
      </Button>
      <Each of={shown()} key="index">
        {(entry) => (
          <Button
            onPress={() => (entry().select ?? p.showAll)()}
            hoverStyle={hover()}
            style={{ ...row, height: 33, paddingHorizontal: 9, gap: 8, borderRadius: 7 }}
          >
            <Slot
              name="conversation.session.panel.activity.icon"
              store={p.store}
              entryKey={p.kind}
              owner={{ activity: entry(), kind: p.kind }}
            >
              <If
                when={p.icon === "person"}
                else={
                  <Icon
                    name={p.icon}
                    size={14}
                    tint={entry().status === "running" ? colors.accent : colors.muted}
                  />
                }
              >
                <AgentStatus status={entry().status} />
              </If>
            </Slot>
            <Slot
              name="conversation.session.panel.activity.item.content"
              store={p.store}
              entryKey={p.kind}
              owner={{ activity: entry(), kind: p.kind }}
            >
              <Text style={{ color: colors.text, flex: 1, numberOfLines: 1, fontSize: 13 }}>
                {entry().title}
              </Text>
            </Slot>
            <Slot
              name="conversation.session.panel.activity.item.actions"
              store={p.store}
              entryKey={p.kind}
              owner={{ activity: entry(), kind: p.kind }}
            />
            <If when={expanded()}>
              <Slot
                name="conversation.session.panel.activity.item.details"
                store={p.store}
                entryKey={p.kind}
                owner={{ activity: entry(), kind: p.kind }}
              />
            </If>
            <If when={expanded() && p.icon !== "person"}>
              <Slot
                name="conversation.session.panel.activity.item.status"
                store={p.store}
                entryKey={p.kind}
                owner={{ activity: entry(), kind: p.kind }}
              >
                <Text style={note()}>{entry().status}</Text>
              </Slot>
            </If>
          </Button>
        )}
      </Each>
      <If when={expanded() || shown().length < p.entries.length}>
        <Button
          onPress={p.showAll}
          style={{ ...row, height: 28, paddingHorizontal: 9, borderRadius: 7 }}
          hoverStyle={hover()}
        >
          <Text style={{ ...note(), color: colors.accent }}>{p.allLabel}</Text>
        </Button>
      </If>
    </View>
  );
}

type OverviewProps = { store: DshStore; details: DetailLayout };

function OverviewIcon() {
  // Fit the Gallery text glyph's 13×15 frame to the adjacent 14×12 sidebar frame.
  return <View style={{ transform: [{ scaleX: 14 / 13 }, { scaleY: 12 / 15 }] }}>
    <Icon name="menu" size={16} tint={colors.text} />
  </View>;
}

export function Overview(p: OverviewProps & { ssh?: WorkspaceProviderController }) {
  const { overviewOpen: open, overviewPlacement: mode } = p.details;
  const t = translator(p.store);
  const popup = () => !mode() || mode() === "popup";
  const label = () => t("概览", "Overview");
  modalEscape(
    () => popup() && open(),
    () => open.set(false),
  );
  cleanup(() => open.set(false));
  const overview = (
    <If
      when={popup()}
      else={
        <GlassKey
          titleBar
          icon={OverviewIcon}
          testID="desktop-overview"
          label={label()}
          expanded={open()}
          action={() => open.set(!open())}
        />
      }
    >
      <Popover
        open={open()}
        onOpenChange={(e) => open.set(e.open)}
        placement="bottom"
        align="end"
        offset={9}
        margin={10}
        trigger={<GlassKey titleBar icon={OverviewIcon} testID="desktop-overview" label={label()} />}
        popupStyle={{
          ...popupSurface(),
          width: 324,
          maxHeight: Math.min(540, windowSize().height - 78),
          overflow: "hidden",
        }}
      >
        <If when={open()}>
          <OverviewContent {...p} popup />
        </If>
      </Popover>
    </If>
  );
  return (
    <>
      <If when={p.ssh?.isProject() && !p.ssh.connected()}>
        <ActionButton
          size="small"
          variant="secondary"
          testID="ssh-resume"
          busy={p.ssh!.busy()}
          disabled={p.ssh!.busy()}
          onPress={() => void p.ssh?.reconnect()}
          label={t("重新连接", "Reconnect")}
        />
      </If>
      {overview}
    </>
  );
}

// The host occupies only the actual chat column, outside its own reserved margin.
// Opening the workspace or resizing either sidebar can therefore change the mode.
export function OverviewHost(p: OverviewProps & { children: JSX.Element }) {
  if (!platform.desktop) return p.children;
  const { overviewOpen: open, overviewPlacement: mode, conversationWidth } = p.details;
  const shown = computed(() => open() && !!mode() && mode() !== "popup");
  const mounted = linkedSignal((): boolean => {
    p.store.activeSessionId();
    return mode() !== "popup" && !reduceMotion() && untracked(shown);
  });
  const reveal = createAnimatedValue(0);
  const slide = reveal.interpolate({ inputRange: [0, 1], outputRange: [chrome.details, 0] });
  const easing = Easing.bezier(0.16, 1, 0.3, 1);
  let root: ViewRef | undefined;
  let reserved = false;
  effect(() => {
    const next = shown() && mode() === "beside";
    if (reserved === next) return;
    reserved = next;
    if (!reduceMotion())
      root?.animateLayout({ type: "bezier", bezier: [0.16, 1, 0.3, 1], duration: 500 });
  });
  effect(() => {
    const visible = shown();
    const target = visible ? 1 : 0;
    if (mode() === "popup" || reduceMotion() || !p.store.activeSessionId()) {
      reveal.set(target);
      return;
    }
    if (!visible && !untracked(mounted)) {
      reveal.set(0);
      return;
    }
    void reveal.timing(target, { duration: 400, easing }).then(({ finished }) => {
      if (finished && !visible && !shown()) mounted.set(false);
    });
  });
  cleanup(() => reveal.stop());
  return (
    <View
      ref={(node) => {
        root = node;
      }}
      testID="overview-host"
      class="flex-1 overflow-hidden"
      onLayout={({ bounds }) => conversationWidth.set(bounds.size.width)}
    >
      <View
        testID="overview-chat"
        style={{
          flex: 1,
          minWidth: 0,
          marginRight: shown() && mode() === "beside" ? chrome.details : 0,
        }}
      >
        {p.children}
      </View>
      <If when={shown() || mounted()}>
        <View
          testID="overview-panel"
          onLayout={() => {
            // Only a card that actually reached the screen needs an exit animation.
            if (shown() && !reduceMotion()) mounted.set(true);
          }}
          style={{
            ...popupSurface(),
            position: "absolute",
            right: 8,
            top: titleBarHeight() + 8,
            width: chrome.details - 16,
            maxHeight: "95%",
            opacity: reveal,
            translate: [slide, 0],
            pointerEvents: shown() ? "auto" : "none",
            overflow: "hidden",
          }}
        >
          <OverviewContent store={p.store} details={p.details} />
        </View>
      </If>
    </View>
  );
}

function OverviewContent(p: OverviewProps & { popup?: boolean }) {
  const s = p.store,
    t = translator(s),
    open = p.details.overviewOpen;
  const cwd = computed(() => workspacePath(s));
  const providerSection = () => getWorkspaceProvider(s)?.workspaceProvider?.OverviewSection;
  const stats = linkedSignal<{ added: number; removed: number; files: number } | null>(() => {
    cwd();
    return null;
  });
  const fallback = computed(() =>
    s
      .transcript()
      .changes.reduce(
        (n, f) => ({ added: n.added + f.additions, removed: n.removed + f.deletions }),
        { added: 0, removed: 0 },
      ),
  );
  const agents = computed(() => {
    const chat = s.transcript();
    if (chat.subagents.length)
      return [...chat.subagents]
        .sort(
          (a, b) =>
            Number(b.status === "running") - Number(a.status === "running") ||
            b.updatedAt - a.updatedAt,
        )
        .map((a) => ({
          title: a.role || a.name || a.id,
          status: a.status,
          select: () => {
            open.set(false);
            p.details.openWorkspace(agentTab(s) ?? "subagents", undefined, a.id);
          },
        }));
    return projectTurns(chat).dispatches.map((a) => ({
      title: a.summary || a.name,
      status: a.status,
    }));
  });
  const jobs = computed(() =>
    [...s.transcript().jobs]
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((job) => ({ title: job.description ?? job.command, status: job.status })),
  );
  const tools: [WorkspaceTab, IconName, string, string][] = [
    ["changes", "diff", "审查", "Review"],
    ["files", "file", "文件", "Files"],
    ["terminal", "terminal", "终端", "Terminal"],
    ["browser", "link", "浏览器", "Browser"],
  ];
  const select = (tab: WorkspaceTab) => {
    open.set(false);
    if (tab === "terminal") {
      if (!isSshPath(cwd())) s.ensureTerminal();
      p.details.openTerminal();
    } else p.details.openWorkspace(tab);
  };
  const counts = computed(() => stats() ?? fallback());
  effect(() => {
    if (!open() || !cwd() || isSshPath(cwd())) return;
    let cancelled = false,
      loading = false;
    const path = cwd();
    const update = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await s.requestAsync<{ added: number; removed: number; files: number }>(
          "git/reviewStats",
          { cwd: path },
        );
        if (!cancelled) stats.set(result);
      } catch {
        if (!cancelled) stats.set(null);
      } finally {
        loading = false;
      }
    };
    void update();
    const timer = setInterval(() => void update(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  });
  const title = () => t("概览", "Overview");
  const item = () => ({ ...row, height: 33, gap: 8, paddingHorizontal: 9, borderRadius: 7 });
  const hover = () => ({ backgroundColor: alpha(colors.text, 0.065) });
  const heading = () => ({
    ...note(),
    fontWeight: "600" as const,
    paddingHorizontal: 9,
    paddingVertical: 6,
  });
  return (
    <Scroll
      testID={p.popup ? "overview-popup" : "overview-content"}
      style={{
        flexShrink: 1,
        maxHeight: p.popup ? Math.min(528, windowSize().height - 90) : undefined,
      }}
      contentStyle={{ padding: 7 }}
    >
      <View style={{ ...row, justifyContent: "space-between" }}>
        <Text style={heading()}>{title()}</Text>
        <Tool
          compact
          name="more-vertical"
          label={t("更多工具", "More tools")}
          onPress={() => select("new")}
        />
      </View>
      <Each of={tools}>
        {(tool) => (
          <Button
            testID={"overview-" + tool()[0]}
            onPress={() => select(tool()[0])}
            style={item()}
            hoverStyle={hover()}
          >
            <Icon name={tool()[1]} size={16} tint={colors.muted} />
            <Text style={{ color: colors.text, fontSize: 13 }}>{t(tool()[2], tool()[3])}</Text>
            <If when={tool()[0] === "changes"}>
              <Stats added={counts().added} removed={counts().removed} />
            </If>
          </Button>
        )}
      </Each>
      <Slot
        name="conversation.session.panel.environment.row"
        store={s}
        owner={{ details: p.details }}
      />
      <Each of={open() && providerSection() ? [providerSection()!] : []}>
        {(item) => {
          const Section = item();
          return <Section store={s} />;
        }}
      </Each>
      <Each of={s.activeSessionId() ? [s.activeSessionId()!] : []} key={(id) => id}>
        {() => (
          <>
            <ActivityGroup
              store={s}
              kind="subagents"
              title={t("子代理", "Subagents")}
              entries={agents()}
              icon="person"
              showAll={() => select("subagents")}
              allLabel={t("查看全部子代理", "View all subagents")}
            />
            <Slot
              name="conversation.session.panel.section"
              store={s}
              owner={{ details: p.details }}
            />
            <Each of={workspaceSlots(s).filter((slot) => slot.resources)} key={(slot) => slot.tab}>
              {(slot) =>
                slot().resources!.renderSection({
                  store: s,
                  open: (id) => {
                    open.set(false);
                    p.details.openWorkspace(slot().tab, undefined, undefined, id);
                  },
                  close: (id) => p.details.dismissedResource.set({ tab: slot().tab, id }),
                })
              }
            </Each>
            <ActivityGroup
              store={s}
              kind="jobs"
              title={t("后台任务", "Background tasks")}
              entries={jobs()}
              icon="terminal"
              showAll={() => select("jobs")}
              allLabel={t("查看全部后台任务", "View all background tasks")}
            />
          </>
        )}
      </Each>
    </Scroll>
  );
}
