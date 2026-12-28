import { computed, effect, keymap, signal, Text, View } from "nsh";
import { Button, Progress, Tab, Tabs } from "nsh/base";
import { listRow } from "../../components/gallery-ui/look/surface";
import { TuiInput } from "../ui/tui-input";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { agentAnchors, aggregate, compileQuery, descendants, detailPage, projectMatches, seekStep, traceLayout, wave } from "../pages/trajectory-model";
import { formatTokens } from "../status/status-metrics";
import { truncateCells } from "../utils/cells";
import { bindSurface, cursorFor, type Surface } from "./surface";
import { agentPreview, columns, duration, indexTrace, ledgerRows, metricRow, preview, stepLabel } from "./trace-model";

const sorts = ["totalMs", "totalTokens", "count", "errorCount"] as const;
const metrics = ["durationMs", "tokens", "errors"] as const;
const row = { height: CELL_HEIGHT, lineHeight: CELL_HEIGHT, numberOfLines: 1, flexShrink: 0 } as const;
const ink = "font-mono text-xs text-foreground";
const dim = "font-mono text-xs text-muted-foreground";
const bold = "font-mono text-xs font-bold text-foreground";
const center = (index: number, size: number, count: number) => Math.max(0, Math.min(index - Math.floor(size / 2), count - size));
type Scope = { kind: "session" | "roster" } | { kind: "agent" | "parent" | "descendants"; id: string };

function Metric(props: { data: ReturnType<typeof metricRow> }) {
  return (
    <View class="flex-row">
      <Text style={row}>{props.data.label}</Text>
      <Progress
        value={props.data.percent}
        style={{ width: props.data.meterColumns * CELL_WIDTH }}
      />
      <Text style={row}>{props.data.detail}</Text>
    </View>
  );
}

export function TrajectoryPanel(props: { ctx: Surface }) {
  const { ctx } = props;
  return <TraceView store={ctx.store} width={ctx.width} rows={ctx.rows} t={ctx.t} panel={ctx} />;
}

export function TraceView(props: Pick<Surface, "store" | "width" | "rows" | "t"> & { panel?: Surface; onBack?: () => void }) {
  const { t, panel } = props;
  const full = !panel;
  const width = () => Math.max(1, props.width());
  const state = props.store.transcript;
  const trace = computed(() => indexTrace(state()));
  const source = () => state().trajectory.steps;
  const query = signal(""), editing = signal(false), composing = signal(false);
  const hot = signal(false), expanded = signal(false), follow = signal(true);
  const sort = signal(0), projection = signal(0), scroll = signal(0);
  const scope = signal<Scope>({ kind: "session" });
  const agents = () => state().subagents;
  const anchors = computed(() => agentAnchors(agents(), source(), trace().tools));
  const anchor = computed(() => {
    const current = scope();
    return "id" in current ? agents().find(a => a.id === current.id) : undefined;
  });
  const parent = () => anchors().byAgent.get(anchor()?.id ?? "");
  const inLane = () => scope().kind !== "session" && scope().kind !== "parent";
  const roster = computed(() => {
    const agent = anchor();
    const all = !agent ? agents() : scope().kind === "agent" ? [agent] : descendants(agents(), agent.id);
    const text = query().trim().toLowerCase();
    return text ? all.filter(a => [a.id, a.name, a.role, a.model, a.summary, a.status].join(" ").toLowerCase().includes(text)) : all;
  });
  const laneCursor = cursorFor(() => roster().length);
  const lane = () => roster()[laneCursor.current()];
  const scoped = computed(() => scope().kind === "parent" ? source().filter(s => s.turn === parent()?.turn) : source());
  const match = computed(() => projectMatches(scoped(), compileQuery(query(), trace().tools), width()));
  const steps = () => match().rows;
  const ledger = computed(() => ledgerRows(steps()));
  const groups = computed(() => {
    const key = sorts[sort()];
    return aggregate(steps()).sort((a, b) => b[key] - a[key] || b.count - a.count);
  });
  const ranking = cursorFor(() => groups().length);
  const cursor = cursorFor(() => steps().length);
  const index = () => follow() ? Math.max(0, steps().length - 1) : cursor.current();
  const current = () => steps()[index()];
  const axis = () => hot() ? [t("Time", "耗时"), "Tok", t("Count", "次数"), t("Errors", "错误")][sort()]
    : [t("Time", "耗时"), "Tok", t("Errors", "错误")][projection()];
  const hint = () => {
    if (editing()) return t("Enter apply · Esc clear", "回车应用 · Esc 清空");
    if (expanded()) return t("↵ collapse · j/k page", "↵ 收起 · j/k 翻页");
    if (hot()) return t("Tab back · t sort · ↵ jump", "Tab 时序 · t 排序 · ↵ 跳转");
    if (!full) return t("↵ expand · Tab hot · m unit", "↵ 展开 · Tab 热点 · m 度量");
    const drill = agents().length ? t("a lanes · ", "a 轨道 · ") : "";
    return drill + (inLane() ? t("↑↓ select · ↵ detail · / filter · Esc session", "↑↓ 选择 · ↵ 详情 · / 筛选 · Esc 会话")
      : t("/ filter · ↵ inspect · h hotspots · m wave · [ ] errors · { } turns · g/G", "/ 筛选 · ↵ 详情 · h 热点 · m 波形 · [ ] 错误 · { } 轮次 · g/G"));
  };
  const geometry = computed(() => traceLayout(props.rows(), full, editing(), !inLane() && !!scoped().length,
    !hot() && !!(inLane() ? lane() : current()), expanded()));
  const visible = computed(() => {
    const { offsets, lines } = ledger();
    const first = center(offsets[index()] ?? 0, geometry().list, lines.length);
    return lines.slice(first, first + geometry().list);
  });
  const ranked = computed(() => {
    const count = inLane() ? roster().length : groups().length;
    const first = center((inLane() ? laneCursor : ranking).current(), geometry().list, count);
    return Array.from({ length: Math.min(count, geometry().list) }, (_, i) => first + i);
  });
  const band = computed(() => wave(scoped(), width(), metrics[projection()]));
  const ruler = computed(() => {
    const { columns, targets } = match();
    const first = columns[visible()[0]?.index ?? 0], last = columns[visible()[visible().length - 1]?.index ?? 0];
    return Array.from(band(), (_, i) => i === columns[index()] ? "▲" : query() && !targets.has(i) ? "·"
      : i === first ? "▐" : i === last ? "▌" : i > first && i < last ? "▀" : "─").join("");
  });
  // NSH reserves two leading cells for the preview's disclosure.
  const detailWidth = () => Math.max(1, width() - 2);
  const lines = computed(() =>
    inLane()
      ? lane()
        ? agentPreview(lane(), detailWidth())
        : []
      : current()
        ? preview(current(), trace(), detailWidth(), full)
        : [],
  );
  const page = () => Math.max(1, geometry().detail - 1);
  const offset = () => detailPage(lines().length, page(), scroll(), 0);
  const detail = computed(() => lines().slice(offset(), offset() + page()));
  const scrollDetail = (by: number) => scroll.set(detailPage(lines().length, page(), scroll(), by));
  const closeDetail = () => { expanded.set(false); scroll.set(0); };
  function select(i: number) {
    closeDetail();
    if (hot()) ranking.select(i);
    else if (inLane()) laneCursor.select(i);
    else { cursor.select(i); follow.set(i >= steps().length - 1); }
  }
  function move(by: number) {
    select((hot() ? ranking.current() : inLane() ? laneCursor.current() : index()) + by);
  }
  function changeScope(next: Scope) {
    closeDetail(); query.set(""); editing.set(false); hot.set(false);
    scope.set(next); laneCursor.select(0); ranking.select(0); follow.set(true);
  }
  effect(() => {
    if ((inLane() && !agents().length) || ("id" in scope() && !anchor()) || (scope().kind === "parent" && !parent())) changeScope({ kind: "session" });
  });
  function drill() {
    if (!agents().length || hot()) return;
    const mode = scope().kind;
    if (mode === "session") {
      const id = anchors().byStep.get(current()?.id);
      changeScope(id ? { kind: "agent", id } : { kind: "roster" });
    } else if (mode === "roster" && lane()) changeScope({ kind: "agent", id: lane().id });
    else if (mode === "agent" && parent()) changeScope({ kind: "parent", id: anchor()!.id });
    else if ((mode === "agent" || mode === "parent") && agents().some(a => a.parentId === anchor()?.id)) changeScope({ kind: "descendants", id: anchor()!.id });
    else changeScope({ kind: "session" });
  }
  function switchTab(next: boolean) {
    if (inLane()) changeScope({ kind: "session" });
    closeDetail(); hot.set(next);
  }
  function changeMetric() {
    if (hot()) { sort.update(i => (i + 1) % sorts.length); ranking.select(0); }
    else projection.update(i => (i + 1) % metrics.length);
  }
  function inspect() {
    if (!hot()) {
      if (inLane() ? lane() : current()) { expanded.update(v => !v); scroll.set(0); }
      return;
    }
    const target = groups()[ranking.current()];
    if (!target) return;
    switchTab(false); select(target.first); expanded.set(!full);
  }
  function filter(value: string) {
    query.set(value); select(0);
    if (hot()) { cursor.select(0); follow.set(false); }
  }
  function escape(quit = false) {
    if (editing()) { editing.set(false); filter(""); }
    else if (expanded()) closeDetail();
    else if (query()) filter("");
    else if (!quit && scope().kind !== "session") changeScope({ kind: "session" });
    else props.onBack?.();
  }
  function navigate(key: string) {
    if (key === "tab") switchTab(!hot());
    else if (key === "enter") inspect();
    else if (key === (hot() ? "t" : "m")) changeMetric();
    else if (key === "up" || key === "down") move(key === "up" ? -1 : 1);
    else if (key === "pageup" || key === "pagedown") move((key === "pageup" ? -1 : 1) * geometry().list);
    else if (key === "home" || key === "end") move(key === "home" ? -Infinity : Infinity);
    else if (!hot() && expanded() && (key === "j" || key === "k")) scrollDetail(key === "j" ? 1 : -1);
    else return false;
    return true;
  }
  function seek(by: -1 | 1, turn: boolean) {
    if (inLane() || hot()) return;
    const target = seekStep(steps(), index(), by, turn);
    if (target !== index()) select(target);
  }
  const openFilter = () => { closeDetail(); editing.set(true); };
  if (panel) bindSurface(panel, hint, navigate);
  else effect(() => {
    if (props.store.overlay() || composing()) return;
    const opts = { when: "always", overFocused: true } as const;
    if (editing()) return keymap.bind({ escape: () => escape(), enter: () => editing.set(false) }, opts);
    const actions: Record<string, () => void> = {
      escape: () => escape(), q: () => escape(true), "ctrl+t": () => props.onBack?.(), "/": openFilter,
      left: () => switchTab(false), right: () => switchTab(true), h: () => switchTab(!hot()), tab: () => switchTab(!hot()),
      enter: inspect, t: () => navigate("t"), m: () => navigate("m"), g: () => select(0), "shift+g": () => select(Infinity),
      "[": () => seek(-1, false), "]": () => seek(1, false), "shift+[": () => seek(-1, true), "shift+]": () => seek(1, true),
    };
    if (agents().length) actions.a = drill;
    const release = keymap.bind(actions, opts);
    const motions = ["up", "down", "pageup", "pagedown", "home", "end", "j", "k"];
    const repeat = keymap.bind(Object.fromEntries(motions.map(key => [key, () => navigate(key)])), { ...opts, repeat: true });
    return () => { release(); repeat(); };
  });

  function turnHeader(i: number) {
    const turn = steps()[i]?.turn;
    if (turn == null) return "";
    const ms = trace().turns.get(turn)?.durationMs;
    return columns(
      `━ ${t(`Turn ${turn}`, `第 ${turn} 轮`)} `,
      ms == null ? "" : ` ${duration(ms)}`,
      width(),
      "━",
    );
  }
  function stepMetric(i: number) {
    const step = steps()[i];
    if (!step) return;
    const tool = trace().tools.get(step.id);
    const label = stepLabel(step) + (tool?.summary && tool.summary !== step.label ? ` ${tool.summary}` : "");
    const time = step.status === "running" ? "…" : duration(step.durationMs);
    const tok = `${formatTokens(step.tokens)} tok`;
    const right = full && width() >= 56 ? `${time.padStart(6)} ${tok.padStart(9)}` : projection() === 1 ? tok : time;
    return projection() === 1 ? metricRow(i === index(), label, step.tokens, ledger().tokens, right, width())
      : metricRow(i === index(), label, step.durationMs, ledger().ms, right, width());
  }
  function groupMetric(i: number) {
    const key = sorts[sort()], group = groups()[i];
    if (!group) return;
    const value = group[key];
    const right = full && width() >= 60 ? `${duration(group.totalMs).padStart(6)} ${formatTokens(group.totalTokens).padStart(6)} tok ${group.errorCount} err`
      : key === "totalMs" ? duration(value) : key === "totalTokens" ? formatTokens(value) : String(value);
    return metricRow(i === ranking.current(), `${group.errorCount ? "!" : "·"} ${group.key} ×${group.count}`, value, groups()[0][key], right, width());
  }
  function laneText(i: number) {
    const agent = roster()[i];
    if (!agent) return "";
    return columns(`${laneCursor.current() === i ? "▸" : " "} ${agent.name || agent.role || agent.id} · ${agent.status}`,
      [agent.elapsedMs == null ? "" : duration(agent.elapsedMs), `${formatTokens(agent.tokens)} tok`].filter(Boolean).join(" · "), width());
  }
  const title = computed(() => {
    const { turns, errors, span } = ledger();
    const counts = inLane() ? t(`${roster().length} agents`, `${roster().length} 个代理`)
      : [t(`${turns} turns · ${steps().length} steps`, `${turns} 轮 · ${steps().length} 步`),
        errors ? t(`${errors} errors`, `${errors} 错误`) : "", span && width() >= 56 ? duration(span) : "",
        width() >= 75 ? state().backend : ""].filter(Boolean).join(" · ");
    const name = scope().kind === "parent" ? t(`Parent turn ${parent()?.turn}`, `父回合 ${parent()?.turn}`)
      : scope().kind === "descendants" ? t("Agent subtree", "代理及后代")
      : inLane() ? t("Agent summary", "代理摘要") : t("Trajectory", "会话轨迹");
    return columns(`✦ ${name}  ${anchor()?.role || state().title || state().cwd || ""}`, counts, width() - 2);
  });
  const detailTitle = () => {
    const pos = inLane()
      ? `${laneCursor.current() + 1}/${roster().length}`
      : `${index() + 1}/${steps().length}`;
    const progress =
      expanded() && lines().length > page()
        ? `${offset() + 1}–${offset() + detail().length}/${lines().length} · `
        : "";
    return columns(
      `─ ${inLane() ? lane()?.name || lane()?.role || lane()?.id : (current()?.label ?? "")} `,
      ` ${progress}${pos}`,
      detailWidth(),
      "─",
    );
  };
  const focus = () => panel?.panel.focusPanel();
  return (
    <View
      testID={full ? "tui-trajectory-view" : "tui-trace-panel"}
      style={{ height: props.rows() * CELL_HEIGHT, overflow: "hidden" }}
      onWheel={(event) => {
        const by = Math.sign(event.delta.y);
        if (!hot() && expanded()) scrollDetail(by);
        else move(by);
      }}
    >
      <If when={geometry().header}>
        <View class="flex-row" style={{ height: CELL_HEIGHT }}>
          <Text class={bold} style={{ ...row, flex: 1 }}>
            {title()}
          </Text>
          <Button focusable={false} onPress={() => props.onBack?.()}>
            <Text class={dim} style={row}>
              {" "}
              ✕
            </Text>
          </Button>
        </View>
      </If>
      <View class="flex-row justify-between" style={{ height: CELL_HEIGHT }}>
        <Tabs orientation="horizontal" class="flex-row" style={{ height: CELL_HEIGHT }}>
          <Tab
            focusable={false}
            selected={!hot() && !inLane()}
            onPress={() => {
              focus();
              switchTab(false);
            }}
          >
            <Text class={ink} style={row}>
              {t(width() < 28 ? "Trace" : "Timeline", "时序")}
            </Text>
          </Tab>
          <Tab
            focusable={false}
            selected={hot()}
            onPress={() => {
              focus();
              switchTab(true);
            }}
          >
            <Text class={ink} style={row}>
              {t("Hotspots", "热点")}
            </Text>
          </Tab>
          <If when={full && !!agents().length && !hot()}>
            <Tab focusable={false} selected={inLane()} onPress={drill}>
              <Text class={ink} style={row}>
                {t("Agents", "轨道")}
              </Text>
            </Tab>
          </If>
        </Tabs>
        <If when={full}>
          <Button focusable={false} style={{ flex: 1 }} onPress={openFilter}>
            <Text
              class={dim}
              style={row}
            >{`/ ${query()}  ${inLane() ? `${roster().length}` : `${steps().length}/${scoped().length}`}`}</Text>
          </Button>
        </If>
        <If when={!inLane()}>
          <Button
            focusable={false}
            onPress={() => {
              focus();
              changeMetric();
            }}
          >
            <Text class={dim} style={row}>
              {axis()}
            </Text>
          </Button>
        </If>
      </View>
      <If when={editing()}>
        <View class="flex-row" style={{ height: CELL_HEIGHT }}>
          <TuiInput
            testID="tui-trajectory-filter"
            autoFocus
            value={query()}
            class="flex-1"
            ref={(ref) => {
              if (query()) ref.setSelection(query().length, query().length);
            }}
            placeholder={
              inLane()
                ? t("Name or role", "名称或角色")
                : "tool: kind: turn: err: run: >10s <1s tok>1k"
            }
            onCompositionChange={(e) => composing.set(e.composing)}
            onChange={(e) => filter(e.value)}
          />
        </View>
      </If>
      <If when={geometry().band}>
        <View
          testID="tui-trace-wave"
          focusable={false}
          onPress={(event) => {
            const i = match().targets.get(Math.floor(event.position.x / CELL_WIDTH));
            if (i == null) return;
            focus();
            switchTab(false);
            select(i);
          }}
        >
          <Text class={ink} style={row}>
            {band()}
          </Text>
          <Text class={dim} style={row}>
            {ruler()}
          </Text>
        </View>
      </If>
      <View
        style={{
          height: geometry().list * CELL_HEIGHT,
          marginVertical: geometry().gap * CELL_HEIGHT,
          overflow: "hidden",
        }}
      >
        <If when={!(inLane() ? roster().length : steps().length)}>
          <Text class={dim} style={row}>
            {query() ? t("No matches", "无匹配项") : t("No recorded steps.", "尚无轨迹记录。")}
          </Text>
        </If>
        <If when={!hot() && !inLane()}>
          <Each of={visible()} key="index">
            {(entry) => (
              <Button
                focusable={false}
                selected={!entry().header && entry().index === index()}
                {...listRow()}
                onPress={() => {
                  focus();
                  if (!entry().header && entry().index === index()) inspect();
                  else select(entry().index);
                }}
              >
                <If
                  when={entry().header}
                  else={
                    <If when={stepMetric(entry().index)}>
                      {(metric) => <Metric data={metric()} />}
                    </If>
                  }
                >
                  <Text class={dim} style={row}>
                    {turnHeader(entry().index)}
                  </Text>
                </If>
              </Button>
            )}
          </Each>
        </If>
        <If when={hot() || inLane()}>
          <Each of={ranked()} key="index">
            {(i) => (
              <Button
                focusable={false}
                selected={i() === (hot() ? ranking : laneCursor).current()}
                {...listRow()}
                onPress={() => {
                  focus();
                  select(i());
                  inspect();
                }}
              >
                <If when={hot()} else={<Text style={row}>{laneText(i())}</Text>}>
                  <If when={groupMetric(i())}>{(metric) => <Metric data={metric()} />}</If>
                </If>
              </Button>
            )}
          </Each>
        </If>
      </View>
      <If when={geometry().detail > 0}>
        <Button
          testID="tui-trace-preview"
          expanded={expanded()}
          focusable={false}
          style={{ height: geometry().detail * CELL_HEIGHT, overflow: "hidden" }}
          onPress={() => {
            focus();
            inspect();
          }}
        >
          <Text class={bold} style={row}>
            {detailTitle()}
          </Text>
          <Each of={detail()} key="index">
            {(line, i) => (
              <Text class={i() || offset() ? ink : dim} style={row}>
                {truncateCells(line(), detailWidth())}
              </Text>
            )}
          </Each>
        </Button>
      </If>
      <If when={geometry().footer}>
        <Text class={dim} style={row}>
          {truncateCells(hint(), width())}
        </Text>
      </If>
    </View>
  );
}
