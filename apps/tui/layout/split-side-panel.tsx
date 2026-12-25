import { cleanup, computed, effect, inputModality, Scroll, signal, Text, View, windowSize, type ScrollRef } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH, TUI_PANELS } from "../config";
import type { TuiPanelId, TuiScene } from "../types/navigation";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { createSidePanel, type ControlledPanel, type SidePanel } from "../side-panel/controller";
import { type Surface } from "../side-panel/surface";
import { InfoPanel, TodoPanel, JobsPanel, AgentsPanel } from "../side-panel/session-panels";
import { BtwPanel, TimelinePanel, TrajectoryPanel } from "../side-panel/activity-panels";
import { PluginsPanel, WorkspacePanel } from "../side-panel/resource-panels";

export { createSidePanel };

interface PanelMeta {
  compactEn: string;
  shortEn: string;
  compactZh: string;
  shortZh: string;
  en: string;
  zh: string;
}

const labels: Record<TuiPanelId, PanelMeta> = {
  todo: { compactEn: "TD", shortEn: "todo", compactZh: "待", shortZh: "待办", en: "Goal & Todos", zh: "目标与待办" },
  info: { compactEn: "IN", shortEn: "info", compactZh: "信", shortZh: "信息", en: "Session Info", zh: "会话信息" },
  jobs: { compactEn: "JB", shortEn: "jobs", compactZh: "任", shortZh: "任务", en: "Jobs", zh: "后台任务" },
  btw: { compactEn: "BT", shortEn: "btw", compactZh: "问", shortZh: "旁问", en: "BTW", zh: "旁支问答" },
  trace: { compactEn: "TR", shortEn: "trace", compactZh: "轨", shortZh: "轨迹", en: "Trajectory", zh: "轨迹" },
  agents: { compactEn: "AG", shortEn: "agent", compactZh: "代", shortZh: "代理", en: "Agents", zh: "子代理" },
  workspace: { compactEn: "WS", shortEn: "ws", compactZh: "区", shortZh: "工作", en: "Workspace", zh: "工作区" },
  plugins: { compactEn: "PL", shortEn: "plug", compactZh: "插", shortZh: "插件", en: "Plugins", zh: "插件" },
  timeline: { compactEn: "TL", shortEn: "time", compactZh: "时", shortZh: "时间", en: "Timeline", zh: "时间线" },
};

type ExpandPanel = (id: "jobs" | "agents" | "trace" | "workspace") => void;

function PanelBar(props: { ctx: Surface; onExpand?: ExpandPanel }) {
  const active = () => props.ctx.panel.activePanel();
  const seenFailures = signal<string[]>([]);
  const failed = () => props.ctx.store.transcript().jobs.filter(j => j.status === "failed").map(j => j.id);
  effect(() => { if (active() === "jobs") seenFailures.set(failed()); });
  const unread = computed(() => failed().filter(id => !seenFailures().includes(id)).length);
  const badge = (id: TuiPanelId) => id === "jobs" ? unread() : 0;
  const title = (id: TuiPanelId) => props.ctx.t(labels[id].en, labels[id].zh);
  const tabLabel = (id: TuiPanelId, num: string) => {
    const meta = labels[id];
    const width = iconWidth();
    const base = width >= 6 ? props.ctx.t(meta.shortEn, meta.shortZh)
      : width >= 3 ? props.ctx.t(meta.compactEn, meta.compactZh)
      : num;
    const count = badge(id);
    return base + (count ? String(Math.min(9, count)) : "");
  };
  const hovered = signal<TuiPanelId | null>(null);
  // Chat.openPanelFullscreen: an expanded agent is not the session supervisor.
  // The plugin manager stays accessible from /plugin and the plugins panel.
  const expand = () => active() === "trace" || (!!props.onExpand && ["workspace", "agents", "jobs"].includes(active()));
  const open = () => {
    const id = active();
    if (id === "trace") props.ctx.onOpenTrajectory();
    else if (id === "workspace" || id === "agents" || id === "jobs") props.onExpand?.(id);
  };
  const tabs = computed(() => {
    const n = TUI_PANELS.length;
    const i = Math.max(0, TUI_PANELS.findIndex(tab => tab.id === active()));
    const left = Math.floor((n - 1) / 2);
    // Neighbours are circular. Preserve all eight hit targets at 28 cells.
    return Array.from({ length: n }, (_, offset) => TUI_PANELS[(i + n + offset - left) % n]);
  });
  const iconWidth = () => Math.max(2, Math.floor((props.ctx.width() - 2 - Number(expand()) - 8) / (TUI_PANELS.length - 1)));
  const titleWidth = () => props.ctx.width() - 2 - Number(expand()) - iconWidth() * (TUI_PANELS.length - 1);
  const color = () => props.ctx.panel.focused() ? "text-foreground" : "text-muted-foreground";
  return <View class="flex-row items-center overflow-hidden" style={{ height: CELL_HEIGHT, paddingHorizontal: CELL_WIDTH }}>
    <View testID="tui-panel-prev" onPress={() => props.ctx.panel.cycle(-1)}><Text class={`font-mono text-xs ${color()}`}>◀</Text></View>
    <Each of={tabs()} key={tab => tab.id}>{tab => (
      <View testID={`tui-panel-tab-${tab().id}`} accessibilityLabel={`${tab().num} ${title(tab().id)}`}
        onPress={() => props.ctx.panel.openPanel(tab().id)} onMouseEnter={() => hovered.set(tab().id)} onMouseLeave={() => hovered.set(null)}
        class="items-center overflow-hidden hover:bg-muted" style={{ width: CELL_WIDTH * (tab().id === active() ? titleWidth() : iconWidth()) }}>
        <Text class={`font-mono text-xs truncate ${color()} ${tab().id === active() || hovered() === tab().id || badge(tab().id) ? "font-bold" : ""}`}>
          {tab().id === active() ? truncateCells(title(hovered() ?? active()), titleWidth()) : tabLabel(tab().id, tab().num)}
        </Text>
      </View>
    )}</Each>
    <View testID="tui-panel-next" onPress={() => props.ctx.panel.cycle(1)}><Text class={`font-mono text-xs ${color()}`}>▶</Text></View>
    <If when={expand()}><View testID="tui-panel-expand" onPress={open}><Text class={`font-mono text-xs ${color()}`}>⤢</Text></View></If>
  </View>;
}

function Divider(props: { ctx: Surface; height: () => number }) {
  const lit = signal(false);
  const panel = props.ctx.panel;
  let origin = 0, startX = 0;
  const move = (x: number) => {
    const delta = Math.round((x - startX) / CELL_WIDTH);
    if (delta) panel.previewResize(origin + delta);
    else panel.finishResize(false);
  };
  const seam = computed(() => {
    const length = props.height();
    return Array.from({ length }, (_, i) => i === 1 || i === length - 2 ? "├" : "│").join("\n");
  });
  return <View testID="tui-panel-divider" class="overflow-hidden" focusable={false}
    style={{ width: CELL_WIDTH, zIndex: 1 }}
    onMouseEnter={() => lit.set(true)} onMouseLeave={() => lit.set(false)}
    onStartShouldSetResponder={() => true}
    onResponderGrant={e => { startX = e.pageX; origin = panel.chatColumns(); lit.set(true); }}
    onResponderMove={e => move(e.pageX)}
    onResponderRelease={e => { move(e.pageX); panel.finishResize(true); lit.set(false); }}
    onResponderTerminate={() => { panel.finishResize(false); lit.set(false); }}>
    <Text class={`font-mono text-xs ${lit() || props.ctx.panel.focused() ? "text-foreground" : "text-muted-foreground"}`}>{seam()}</Text>
  </View>;
}

type Props = { store: DshStore; onOpenTrajectory: () => void; onScene?: (scene: TuiScene) => void; onExpand?: ExpandPanel } &
  ({ controller: SidePanel } | ControlledPanel);

export function SplitSidePanel(props: Props) {
  const panel = "controller" in props ? props.controller : createSidePanel(props.store,
    () => Math.floor(windowSize().width / CELL_WIDTH), () => false, undefined, undefined, {
      activePanel: () => props.activePanel(), zoomed: () => props.zoomed(),
      onSelectPanel: id => props.onSelectPanel(id), onToggleZoom: () => props.onToggleZoom(), onClose: () => props.onClose(),
    });
  const height = signal(Math.max(1, Math.floor(windowSize().height / CELL_HEIGHT)));
  const rule = () => "─".repeat(panel.panelColumns());
  const color = () => panel.focused() ? "text-foreground" : "text-muted-foreground";
  const hint = signal("");
  let scroll: ScrollRef;
  let offset = 0;
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const ctx: Surface = {
    panel, t,
    get store() { return props.store; },
    width: () => panel.panelColumns() - 2, rows: () => Math.max(1, height() - 4),
    hint: text => hint.set(text),
    get onScene() { return props.onScene; },
    onOpenTrajectory: () => props.onOpenTrajectory(),
    scroll: by => {
      if (by === Infinity) scroll.scrollToEnd({ animated: false });
      else {
        offset = Math.max(0, offset + by * CELL_HEIGHT);
        scroll.scrollTo({ y: offset, animated: false });
      }
    },
  };
  const footer = () => !panel.focused() ? t("Ctrl+B focus panel", "Ctrl+B 聚焦侧栏")
    : panel.editing() ? t("↑ list · Enter submit", "↑ 列表 · Enter 提交")
    : `←→ 1–9 · ${hint()} · ${t("Esc chat · ± width", "Esc 对话 · ± 宽度")}`;
  const active = () => panel.activePanel();
  effect(() => {
    active();
    props.store.activeSessionId();
    offset = 0;
    scroll?.scrollTo({ y: 0, animated: false });
  });
  cleanup(panel.detach);
  return <View testID="tui-split-panel" class="flex-row shrink-0 bg-background" style={{ width: (panel.panelColumns() + 1) * CELL_WIDTH }}
    onLayout={e => height.set(Math.max(1, Math.floor(e.bounds.size.height / CELL_HEIGHT)))}>
    <Divider ctx={ctx} height={height} />
    {/* A click in selectable transcript text clears native focus before
        MouseUp can reach chat. Ignore keyboard-driven blurs when switching tabs. */}
    <View class="flex-1 overflow-hidden" focusable={false}
      onFocusOut={() => { if (inputModality() === "pointer" && !props.store.overlay()) panel.focusChat(); }}
      onMouseUp={event => { if (event.button === "left" && !panel.focused()) panel.focusPanel(); }}>
      <PanelBar ctx={ctx} onExpand={props.onExpand} />
      {/* A TUI focus target decorates its entire subtree. Keep that target
          on the existing single-row rule, never around the panel contents. */}
      <View ref={panel.attach} focusable captureKeys={panel.focused() && !panel.editing() ? "text" : "none"}
        style={{ height: CELL_HEIGHT, flexShrink: 0 }}>
        <Text class={`font-mono text-xs truncate ${color()}`} style={{ height: CELL_HEIGHT }}>{rule()}</Text>
      </View>
      <Scroll ref={node => { scroll = node; }} class="flex-1" onScroll={e => { offset = e.offset.y; }}>
        <View style={{ paddingHorizontal: CELL_WIDTH }}>
          <Each of={[props.store.activeSessionId() ?? ""]} key={sid => sid}>{() => (
            <View>
              <If when={active() === "info"}><InfoPanel ctx={ctx} /></If>
              <If when={active() === "todo"}><TodoPanel ctx={ctx} /></If>
              <If when={active() === "jobs"}><JobsPanel ctx={ctx} /></If>
              <If when={active() === "agents"}><AgentsPanel ctx={ctx} /></If>
              <If when={active() === "btw"}><BtwPanel ctx={ctx} /></If>
              <If when={active() === "trace"}><TrajectoryPanel ctx={ctx} /></If>
              <If when={active() === "timeline"}><TimelinePanel ctx={ctx} /></If>
              <If when={active() === "workspace"}><WorkspacePanel ctx={ctx} /></If>
              <If when={active() === "plugins"}><PluginsPanel ctx={ctx} /></If>
            </View>
          )}</Each>
        </View>
      </Scroll>
      <Text class={`font-mono text-xs truncate ${color()}`} style={{ height: CELL_HEIGHT }}>{rule()}</Text>
      <View class="flex-row items-center overflow-hidden" style={{ height: CELL_HEIGHT, paddingHorizontal: CELL_WIDTH }}>
        <Text class="flex-1 text-muted-foreground font-mono text-xs truncate">{truncateCells(footer(), ctx.width() - 6)}</Text>
        <View testID="tui-panel-zoom-btn" accessibilityLabel="Alt+Z" onPress={panel.toggleZoom}><Text class={`font-mono text-xs ${color()}`}>{panel.zoomed() ? "[−]" : "[z]"}</Text></View>
        <View testID="tui-panel-close" onPress={panel.close}><Text class={`font-mono text-xs ${color()}`}>[×]</Text></View>
      </View>
    </View>
  </View>;
}
