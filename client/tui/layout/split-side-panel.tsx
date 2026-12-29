import { Button, Menu, MenuItem, Tab, Tabs } from "nsh/base";
import { cleanup, computed, effect, inputModality, Scroll, signal, Text, View, windowSize, type ScrollRef } from "nsh";
import { menuItemLabel, menuItemLook, menuPopup } from "../../components/gallery-ui/look/menu";
import type { DshStore } from "../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import type { TuiPanelId, TuiScene } from "../types/navigation";
import { cellWidth, truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { createSidePanel, type ControlledPanel, type SidePanel } from "../side-panel/controller";
import { type Surface } from "../side-panel/surface";
import { InfoPanel, TodoPanel, JobsPanel, AgentsPanel } from "../side-panel/session-panels";
import { TimelinePanel, TrajectoryPanel } from "../side-panel/activity-panels";
import { PluginsPanel, WorkspacePanel } from "../side-panel/resource-panels";

export { createSidePanel };

const labels: Record<string, [string, string]> = {
  todo: ["Todos", "待办"], info: ["Info", "信息"], jobs: ["Jobs", "任务"],
  trace: ["Trace", "轨迹"], agents: ["Agents", "代理"],
  workspace: ["Workspace", "工作区"], plugins: ["Plugins", "插件"], timeline: ["Timeline", "时间线"],
};

type ExpandPanel = (id: "jobs" | "agents" | "trace" | "workspace") => void;

function PanelBar(props: { ctx: Surface }) {
  const { panel, t } = props.ctx;
  const active = panel.activePanel;
  const failed = () =>
    props.ctx.store
      .transcript()
      .jobs.filter((j) => j.status === "failed")
      .map((j) => j.id);
  const seenFailures = computed((previous: string[] | undefined) =>
    active() === "jobs" ? failed() : (previous ?? []),
  );
  const unread = computed(() => failed().filter((id) => !seenFailures().includes(id)).length);
  const title = (id: TuiPanelId) => {
    const pair = panel.slots().get(id)?.labels ?? labels[id];
    return pair ? t(...pair) : panel.panels().find(item => item.id === id)?.label ?? '';
  };
  const label = (id: TuiPanelId) => title(id) + (id === "jobs" && unread() ? String(Math.min(9, unread())) : "");
  const more = () => t("More", "更多");
  // Terminal Tabs inserts two cells between labels. Reserve enough room for
  // any hidden selection in the last slot, so switching never reorders tabs.
  const split = computed(() => {
    const widths = panel.panels().map(tab => cellWidth(title(tab.id)) + Number(tab.id === "jobs"));
    const width = props.ctx.width();
    let used = widths.reduce((sum, w) => sum + w + 2, -2);
    let count = widths.length;
    let last = cellWidth(more());
    if (used > width) {
      while (count && used + last + 4 > width) {
        const w = widths[--count];
        used -= w + 2;
        last = Math.max(last, w);
      }
    }
    return { visible: panel.panels().slice(0, count), hidden: panel.panels().slice(count) };
  });
  const hidden = (id: TuiPanelId) => split().hidden.some((tab) => tab.id === id);
  return (
    <View
      class="flex-row items-center shrink-0 overflow-hidden"
      style={{ height: CELL_HEIGHT, paddingHorizontal: CELL_WIDTH }}
    >
      <Tabs orientation="horizontal" style={{ height: CELL_HEIGHT, flexDirection: "row" }}>
        <Each of={split().visible} key={(tab) => tab.id}>
          {(tab) => (
            <Tab
              testID={`tui-panel-tab-${tab().id}`}
              selected={active() === tab().id}
              onPress={() => panel.openPanel(tab().id)}
            >
              <Text>{label(tab().id)}</Text>
            </Tab>
          )}
        </Each>
      </Tabs>
      <If when={split().hidden.length > 0}>
        <Menu
          align="end"
          {...menuPopup({ minWidth: 16 * CELL_WIDTH })}
          trigger={
            <View testID="tui-panel-more" accessibilityLabel={more()}>
              <Text
                class={`font-mono text-xs ${hidden(active()) ? "font-bold text-foreground" : "text-muted-foreground"}`}
              >
                {`${hidden(active()) ? label(active()) : more()} ▾`}
              </Text>
            </View>
          }
        >
          <Each of={split().hidden} key={(tab) => tab.id}>
            {(tab) => (
              <MenuItem
                testID={`tui-panel-tab-${tab().id}`}
                role="menuitemradio"
                checked={active() === tab().id}
                {...menuItemLook({ style: { height: CELL_HEIGHT } })}
                onSelect={() => panel.openPanel(tab().id)}
              >
                <Text style={menuItemLabel()}>{`${tab().num}  ${label(tab().id)}`}</Text>
              </MenuItem>
            )}
          </Each>
        </Menu>
      </If>
    </View>
  );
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
  const hint = signal<() => string>(() => "");
  let scroll: ScrollRef;
  let offset = 0;
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const ctx: Surface = {
    panel, t,
    get store() { return props.store; },
    width: () => panel.panelColumns() - 2, rows: () => Math.max(1, height() - 4),
    hint: hint.set,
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
  const expandable = () => active() === "trace" || (!!props.onExpand && ["workspace", "agents", "jobs"].includes(active()));
  const expand = () => {
    const id = active();
    if (id === "trace") props.onOpenTrajectory();
    else if (id === "workspace" || id === "agents" || id === "jobs") props.onExpand?.(id);
  };
  const mountedPlugin = () => {
    const slot = panel.pluginPanel();
    return slot ? [slot] : [];
  };
  const footer = () =>
    panel.file() ? hint()() :
    !panel.focused()
      ? t("Ctrl+B focus panel", "Ctrl+B 聚焦侧栏")
      : panel.editing()
        ? t("↑ list · Enter submit", "↑ 列表 · Enter 提交")
        : `←→ 1–${Math.min(panel.panels().length, 9)}${panel.panels().length >= 10 ? ",0" : ""} · ${hint()()} · ${t("Esc chat · ± width", "Esc 对话 · ± 宽度")}`;
  const active = () => panel.activePanel();
  effect(() => {
    active();
    panel.file();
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
      <PanelBar ctx={ctx} />
      {/* NSH ignores zero-sized focus targets. Clip one cell outside the pane so the divider stays plain. */}
      <View ref={panel.attach} focusable captureKeys={panel.focused() && !panel.editing() ? "text" : "none"}
        style={{ position: "absolute", left: -CELL_WIDTH, width: CELL_WIDTH, height: CELL_HEIGHT }} />
      <Text testID="tui-panel-rule" class="font-mono text-xs truncate text-muted-foreground" style={{ height: CELL_HEIGHT }}>{rule()}</Text>
      <Scroll ref={node => { scroll = node; }} class="flex-1" onScroll={e => { offset = e.offset.y; }}>
        <View style={{ paddingHorizontal: CELL_WIDTH }}>
          <Each of={[panel.workspaceKey()]} key={key => key}>{() => (
            <View>
              <If when={active() === "info"}><InfoPanel ctx={ctx} /></If>
              <If when={active() === "todo"}><TodoPanel ctx={ctx} /></If>
              <If when={active() === "jobs"}><JobsPanel ctx={ctx} /></If>
              <If when={active() === "agents"}><AgentsPanel ctx={ctx} /></If>
              <Each of={mountedPlugin()}>{slot => slot().render(ctx)}</Each>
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
        <Text class="flex-1 text-muted-foreground font-mono text-xs truncate">{truncateCells(footer(), ctx.width() - (expandable() ? 11 : 8))}</Text>
        <If when={expandable()}><Button testID="tui-panel-expand" onPress={expand}><Text class={`font-mono text-xs ${color()}`}>⤢</Text></Button></If>
        <Button testID="tui-panel-zoom-btn" accessibilityLabel="Alt+Z" onPress={panel.toggleZoom}><Text class={`font-mono text-xs ${color()}`}>{panel.zoomed() ? "[−]" : "[z]"}</Text></Button>
        <Button testID="tui-panel-close" onPress={panel.close}><Text class={`font-mono text-xs ${color()}`}>[×]</Text></Button>
      </View>
    </View>
  </View>;
}
