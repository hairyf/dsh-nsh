import { cleanup, computed, createAnimatedValue, effect, linkedSignal, reduceMotion, safeArea, Scroll, type ScrollRef, Text, View, type ViewRef, windowSize } from "nsh";
import { Dialog, Sheet, Tab, Tabs } from "nsh/base";
import { alpha, backdrop, Button, colors, isDark, sheetGrabber, sheetPanel, Spinner } from "../../../../components/gallery-ui";
import { TerminalPane } from "../../../../components/terminal";
import type { DshStore } from "../../../../shared/app-store";
import { DetailPanelKey, GlassKey, panelKeyInset } from "../../layout/chrome";
import type { DetailLayout, SessionTab } from "../../layout/detail-layout";
import { clock, elapsed, liveJob, projectTurns } from "./session-data";
import { Empty, Figures, row, type DetailData } from "./parts";
import { Trajectory } from "./trajectory";
import { Changes, Files } from "./files";
import { Context, Progress, Jobs, Subagents } from "./sections";

type Props = { store: DshStore; details: DetailLayout; showPrompt: (seq: number) => void; openTerminal: () => void };

export function SessionDetail(p: Props) {
  const d = p.details;
  const zh = () => p.store.settings().lang === "zh-CN";
  const label = () => zh() ? "对话详情" : "Chat details";
  const dismiss = ({open}: {open: boolean}) => { if (!open && !d.wide()) d.dismiss(); };
  return <>
    <If when={d.wide() && (!!p.store.activeSessionId() || d.terminalMode())}><DetailDock {...p} /></If>
    <If when={d.layout().mode === "sheet"}>
      <Sheet open={d.shown()} side="bottom" accessibilityLabel={label()} onOpenChange={dismiss}
        detents={[{height: Math.round(windowSize().height / 2)}, {height: windowSize().height - safeArea().top - 12}]}
        grabber grabberStyle={sheetGrabber()} grabberAccessibilityLabel={zh() ? "调整详情高度" : "Resize chat details"}
        closeOnSwipe backdropStyle={backdrop()} popupStyle={{ ...sheetPanel("bottom"), paddingHorizontal: 0,
          paddingBottom: safeArea().bottom, gap: 0, width: Math.min(744, windowSize().width), alignSelf: "center" }}>
        <DetailContent {...p} />
      </Sheet>
    </If>
    <If when={d.layout().mode === "page"}>
      <Dialog open={d.shown()} onOpenChange={dismiss} accessibilityLabel={label()} animation="slide"
        style={{ flex: 1, width: "100%", backgroundColor: colors.background, paddingTop: safeArea().top,
          paddingBottom: safeArea().bottom, paddingLeft: safeArea().left, paddingRight: safeArea().right }}>
        <DetailContent {...p} />
      </Dialog>
    </If>
  </>;
}

function DetailDock(p: Props) {
  const d = p.details;
  let dock: ViewRef | undefined, key: ViewRef | undefined, focusInside = false;
  const duration = 340;
  const closing = linkedSignal((): boolean => { p.store.activeSessionId(); windowSize(); reduceMotion(); return false; });
  cleanup(d.bindPanelMotion(opening => {
    if (!opening && focusInside) key?.focus();
    const animate = !reduceMotion() && !!dock;
    if (animate) dock?.animateLayout({ type: "bezier", bezier: [.32, .72, 0, 1], duration });
    closing.set(animate && !opening);
  }));
  // Scoped layout has no completion event. As in NSH's Collapsible, retire the
  // outgoing page after the glide; reversing or leaving the dock cancels this.
  effect(() => {
    if (!closing()) return;
    const timer = setTimeout(() => closing.set(false), duration);
    return () => clearTimeout(timer);
  });
  return <>
    <View ref={dock} testID={d.shown() ? "session-detail-panel" : undefined}
      onFocusIn={() => { focusInside = true; if (!d.shown()) key?.focus(); }} onFocusOut={() => { focusInside = false; }}
      accessibilityElementsHidden={!d.shown()} importantForAccessibility={d.shown() ? "auto" : "no-hide-descendants"}
      style={{ width: d.shown() ? d.layout().size : 0, flexShrink: 0, overflow: "hidden", pointerEvents: d.shown() ? "auto" : "none" }}>
      <If when={d.shown() || closing()}>
        <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: d.layout().size, borderLeftWidth: .5, borderLeftColor: colors.line }}>
          <DetailContent {...p} />
        </View>
      </If>
    </View>
    <DetailPanelKey open={d.shown()} zh={p.store.settings().lang === "zh-CN"} action={d.toggle} bind={r => { key = r; }} />
  </>;
}

function DetailContent(p: Props) {
  return <Each of={[p.store.activeSessionId()]} key={id => id ?? ""}>{() => <DetailPage {...p} />}</Each>;
}

function DetailPage(p: Props) {
  const { store, details: d } = p;
  const chat = store.transcript;
  const zh = () => store.settings().lang === "zh-CN";
  const t = (cn: string, en: string) => zh() ? cn : en;
  const page = () => d.layout().mode === "page";
  const sheet = () => d.layout().mode === "sheet";
  const surface = () => sheet() ? colors.surface : colors.background;
  const title = () => chat().title.trim() || t("未命名对话", "Untitled chat");
  const scroll = createAnimatedValue(0);
  const live = computed(() => chat().running || chat().jobs.some(liveJob));
  const now = linkedSignal(() => { live(); return Date.now(); });
  const data = computed(() => projectTurns(chat()));
  const model: DetailData = { store, data, t, now };
  effect(() => {
    if (!live()) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });
  // Once visible, optional tabs stay available for the lifetime of this session page.
  const jobs = computed<boolean>(seen => !!seen || !!chat().jobs.length || d.requested()?.tab === "jobs");
  const agents = computed<boolean>(seen => !!seen || !!chat().subagents.length || !!data().dispatches.length || d.requested()?.tab === "subagents");
  const tabs = computed(() => {
    const values: SessionTab[] = ["trajectory", "changes", "files", "progress", "context"];
    if (agents()) values.push("subagents");
    if (jobs()) values.push("jobs");
    return values;
  });
  const labels: Record<SessionTab, [string, string]> = { trajectory: ["轨迹", "Trace"], changes: ["改动", "Changes"],
    files: ["文件", "Files"], progress: ["进度", "Progress"], context: ["上下文", "Context"], subagents: ["子代理", "Agents"], jobs: ["后台", "Jobs"] };
  const selected = () => tabs().includes(d.tab()) ? d.tab() : "trajectory";
  let scroller: ScrollRef | undefined, heroHeight = 0, offset = 0;
  effect(() => {
    selected();
    // A new section starts below the pinned tabs, not halfway down the previous list.
    if (offset > heroHeight) scroller?.scrollTo({ y: heroHeight, animated: false });
  });
  const figures = computed(() => {
    const { turns, dispatches } = data();
    const durations = turns.map(turn => elapsed(turn, now()));
    const total = durations.includes(null) ? null : durations.reduce<number>((sum, n) => sum + (n ?? 0), 0);
    const values = [[clock(total), t("用时", "Time")], [String(chat().trajectory.steps.length), t("步骤", "Steps")],
      [String(chat().changes.length), t("改动文件", "Files changed")]];
    if (dispatches.length) values.push([String(dispatches.length), t("子代理", "Agents")]);
    const running = chat().jobs.filter(liveJob).length;
    if (running) values.push([String(running), t("后台", "Jobs")]);
    return values;
  });
  const caption = () => {
    const n = chat().turns.length;
    if (!n) return t("还没有对话轮次", "No turns yet");
    return t(`共 ${n} 轮`, `${n} turn${n === 1 ? "" : "s"}`) + (chat().running ? t(" · 进行中", " · In progress") : "");
  };
  const swipe = (x: number) => {
    if (Math.abs(x) < 44) return;
    const next = tabs()[tabs().indexOf(selected()) + (x < 0 ? 1 : -1)];
    if (next) d.tab.set(next);
  };
  const toggleTerminal = () => {
    if (d.wide()) {
      if (!d.terminalMode()) store.ensureTerminal();
      d.toggleTerminal();
    } else {
      p.openTerminal();
    }
  };
  return <View testID="session-detail" style={{ flex: 1, overflow: "hidden" }}>
    <If when={d.terminalMode()} else={ <>
    <View style={{ ...row, gap: 8, paddingLeft: page() ? 12 : 24, paddingRight: d.wide() ? panelKeyInset : 12, height: d.wide() ? 64 : 56, paddingTop: d.wide() ? 4 : 0 }}>
      <If when={page()}><GlassKey icon="back" label={t("返回", "Back")} action={d.close} /></If>
      <Text style={{ flex: 1, fontSize: 16, fontWeight: "600", color: colors.text, numberOfLines: 1,
        textAlign: page() ? "center" : "left", opacity: page() ? scroll.interpolate({inputRange:[48,68],outputRange:[0,1]}) : 1 }}>
        {page() ? title() : t("对话详情", "Chat details")}
      </Text>
      <GlassKey testID="detail-terminal" icon="terminal" label={t("终端", "Terminal")} action={toggleTerminal} />
    </View>
      <If when={store.syncError() || (store.syncing() && !chat().turns.length)} else={
      <Scroll ref={scroller} style={{ flex: 1 }} scrollValue={scroll} onScroll={e => { offset = e.offset.y; }}
        contentStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        <View onLayout={e => { heroHeight = e.bounds.size.height; }} style={{ gap: 4, paddingHorizontal: 24, paddingTop: 4, paddingBottom: 18,
          opacity: scroll.interpolate({inputRange:[0,72],outputRange:[1,0]}) }}>
          <If when={page()}><Text style={{ color: colors.text, fontWeight: "600", fontSize: 21, numberOfLines: 2 }}>{title()}</Text></If>
          <Text style={{ color: colors.muted, fontSize: 14 }}>{caption()}</Text>
          <View style={{ marginTop: 12 }}><Figures values={figures()} small={figures().length > 3} /></View>
        </View>
        <View style={{ position: "sticky", top: 0, zIndex: 2, paddingHorizontal: sheet() ? 20 : 16, paddingTop: 4, paddingBottom: 12, backgroundColor: surface() }}>
          <Tabs style={{ flexDirection: "row", padding: 3, height: 36, backgroundColor: alpha(colors.text, .065), borderRadius: 12 }}
            indicatorStyle={{ borderRadius: 8, backgroundColor: isDark() ? alpha(colors.text, .2) : colors.surface,
              boxShadow: "0 1px 6px rgba(0,0,0,0.08)" }}>
            <Each of={tabs()} key={v => v}>{v => <Tab testID={`detail-tab-${v()}`} selected={v() === selected()} onPress={() => d.tab.set(v())}
              style={{ flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 8 }}>
              <Text style={{ numberOfLines: 1, fontSize: zh() ? (tabs().length > 5 ? 12 : 14) : (tabs().length > 5 ? 10 : 12),
                fontWeight: selected() === v() ? "600" : "500", color: selected() === v() ? colors.text : colors.muted }}>{t(...labels[v()])}</Text>
            </Tab>}</Each>
          </Tabs>
        </View>
        <View panActivation={{ activeOffsetX: 20, failOffsetY: 12 }} onPanEnd={e => swipe(e.translation.x)}
          style={{ paddingHorizontal: sheet() ? 20 : 16, paddingTop: 4, minHeight: 160, gap: 16 }}>
          <If when={selected() === "trajectory"}><Trajectory model={model} showPrompt={p.showPrompt} /></If>
          <If when={selected() === "changes"}><Changes model={model} /></If>
          <If when={selected() === "files"}><Files model={model} /></If>
          <If when={selected() === "progress"}><Progress model={model} /></If>
          <If when={selected() === "context"}><Context model={model} /></If>
          <If when={selected() === "subagents"}><Subagents model={model} /></If>
          <If when={selected() === "jobs"}><Jobs model={model} /></If>
        </View>
      </Scroll>
    }>
      <View style={{ alignItems: "center", padding: 16 }}>
        <If when={store.syncError()} else={<Spinner size={18} tint={colors.muted} />}>
          <Empty icon="diagnostics" title={t("同步失败", "Sync failed")} hint={store.syncError()} />
          <Button variant="secondary" label={t("重试", "Retry")} onPress={() => store.refreshActiveTranscript()} />
        </If>
      </View>
    </If>
    </>}>
      <TerminalPane store={store} embedded inset={d.wide() ? panelKeyInset : 0} back={d.toggleTerminal} />
    </If>
  </View>;
}
