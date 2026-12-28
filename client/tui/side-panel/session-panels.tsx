import { computed, signal, Text, View } from "nsh";
import { Button, Collapsible, Switch } from "nsh/base";
import { disclosureTriggerLook } from "../../components/gallery-ui/look/disclosure";
import { listRow } from "../../components/gallery-ui/look/surface";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { cellWidth, truncateCells } from "../utils/cells";
import { action, bindSurface, cursorFor, Editor, Line, Meter, Press, Row, Section, type Surface } from "./surface";

export function InfoPanel(props: { ctx: Surface }) {
  const groups = computed(() => {
    const { store, t } = props.ctx;
    const s = store.transcript(), m = s.metrics, c = s.context;
    const hasContext = c.maxTokens > 0;
    const cache = (rate: number) => m.inputTokens > 0 ? `${Math.round(rate)}%` : "—";
    const scope = store.settings().statusBar.cacheScope;
    return [
      { title: t("Session", "会话"), rows: [
        [t("Title", "标题"), s.title], [t("Session ID", "会话 ID"), s.sessionId && `#${s.sessionId.slice(0, 8)}`],
        [t("Directory", "目录"), s.cwd ?? ""], [t("Branch", "分支"), store.gitStatus().branch],
      ] },
      { title: t("Model & mode", "模型与模式"), rows: [
        [t("Model", "模型"), s.model], [t("Effort", "推理强度"), store.choiceName("effort", s.effort)],
        [t("Mode", "模式"), s.planMode ? t("Plan", "规划") : store.choiceName("preset", s.preset)], [t("Permission", "权限"), store.choiceName("permission", s.permission)],
      ] },
      { title: t("Context & usage", "上下文与用量"), meter: hasContext ? c.percent : undefined, rows: [
        [t("Context", "上下文"), hasContext ? `${c.totalTokens} / ${c.maxTokens} · ${c.percent.toFixed(1)}%` : "—"],
        ...(hasContext && (c.systemTokens || c.promptTokens || c.toolTokens) ? [
          [t("System", "系统"), `${c.systemTokens}`], [t("Messages", "消息"), `${c.promptTokens}`],
          [t("Tools", "工具"), `${c.toolTokens}`],
        ] : []),
        ["Tokens", `${m.inputTokens} → ${m.outputTokens}`],
        [t("Cache", "缓存"), scope === "request" ? cache(m.requestCacheHitRate) : scope === "both" ? `${cache(m.requestCacheHitRate)} / ${cache(m.cacheHitRate)}` : cache(m.cacheHitRate)],
        [t("Cost", "费用"), m.costUsd == null || m.costCny == null ? "—" : `$${m.costUsd.toFixed(4)} · ¥${m.costCny.toFixed(3)}`],
        ["TPS", m.tpsSamples.length ? `${m.tpsCurrent.toFixed(1)} · avg ${m.tpsAvg.toFixed(1)} · p95 ${m.tpsP95.toFixed(1)}` : "—"],
      ] },
      { title: t("Runtime", "运行状态"), rows: [
        [t("Profile", "配置"), `${store.runtime().profile} :${store.runtime().serverPort}`],
        [t("Status", "状态"), s.running ? t("Running", "运行中") : t("Idle", "空闲")], [t("Activity", "活动"), s.workingActivity],
        [t("Jobs", "后台任务"), `${s.jobs.filter(j => j.status === "running" || j.status === "stopping").length} / ${s.jobs.length}`],
        [t("Agents", "子代理"), `${s.subagents.length}`], [t("Attention", "待处理"), `${s.approvals.length + s.questions.length}`],
      ] },
    ];
  });
  const labelWidth = computed(() => Math.min(Math.floor(props.ctx.width() / 2), Math.max(...groups().flatMap(group => group.rows.map(r => cellWidth(r[0]))))));
  bindSurface(props.ctx, () => props.ctx.t("↑↓ scroll", "↑↓ 滚动"), () => false);
  return <View><Each of={groups()} key={g => g.title}>{g => (
    <View>
      <Section ctx={props.ctx} title={g().title} />
      <If when={g().meter !== undefined}><Meter value={g().meter ?? 0} label={g().title} /></If>
      <Each of={g().rows} key={r => r[0]}>{row => (
        <View class="flex-row">
          <View style={{ width: (labelWidth() + 1) * CELL_WIDTH }}><Line dim text={truncateCells(row()[0], labelWidth())} /></View>
          <View class="flex-1"><Line text={row()[1] || "—"} /></View>
        </View>
      )}</Each>
    </View>
  )}</Each></View>;
}

export function TodoPanel(props: { ctx: Surface }) {
  const goal = () => props.ctx.store.transcript().goal;
  const todos = () => props.ctx.store.transcript().todos;
  const folded = signal(false);
  const draft = signal("");
  const done = (state: string) => state === "done" || state === "completed";
  const completed = () => todos().filter(row => done(row.status)).length;
  const toggle = () => folded.update(v => !v);
  const update = (patch: Record<string, unknown>) => action(props.ctx, "goal/set", { id: goal().id, revision: goal().revision, ...patch });
  const pause = () => update({ active: true, paused: !goal().paused });
  const submit = () => {
    const objective = draft().trim();
    if (objective && (goal().active ? update({ action: "edit", objective })
      : action(props.ctx, "goal/set", { action: "create", objective }))) draft.set("");
  };
  let edit: (() => void) | undefined;
  bindSurface(
    props.ctx,
    () => props.ctx.t("↵ fold · e edit", "↵ 折叠 · e 编辑"),
    (key) => {
      if (key === "enter" || key === "space") toggle();
      else if (key === "e") edit?.();
      else if (key === "p" && goal().active) pause();
      else return false;
      return true;
    },
  );
  return (
    <View>
      <Section ctx={props.ctx} title={props.ctx.t("Goal", "目标")} />
      <Line
        wrap
        text={
          goal().active
            ? `${goal().paused ? "Ⅱ" : "◎"} ${goal().objective}`
            : props.ctx.t("No active goal.", "当前没有目标。")
        }
      />
      <If when={goal().active}>
        <Line dim text={goal().phase} />
        <View class="flex-row">
          <Press
            ctx={props.ctx}
            text={goal().paused ? props.ctx.t("Resume", "继续") : props.ctx.t("Pause", "暂停")}
            run={pause}
          />
          <Press
            ctx={props.ctx}
            danger
            text={props.ctx.t("Clear", "清除")}
            run={() => update({ active: false, paused: false, objective: "" })}
          />
        </View>
      </If>
      <Editor
        ctx={props.ctx}
        testID="tui-panel-goal-input"
        placeholder={props.ctx.t("Session objective", "会话目标")}
        value={draft()}
        onChange={(v) => draft.set(v)}
        submit={submit}
        label={props.ctx.t("Set", "设定")}
        register={(focus) => {
          edit = focus;
        }}
      />
      <Collapsible
        open={!folded()}
        content={
          <View>
            <If when={!todos().length}>
              <Line dim text={props.ctx.t("No todos yet.", "尚无待办。")} />
            </If>
            <Each of={todos()} key={(row) => row.id}>
              {(row, i) => (
                <Line
                  wrap
                  dim={done(row().status)}
                  text={`${i() + 1 === todos().length ? "└─" : "├─"} ${done(row().status) ? "✓" : row().status === "in-progress" || row().status === "in_progress" ? "◐" : "○"} ${row().title}`}
                />
              )}
            </Each>
          </View>
        }
      >
        <Button
          focusable={false}
          expanded={!folded()}
          onPress={toggle}
          {...disclosureTriggerLook({ style: { marginTop: CELL_HEIGHT } })}
        >
          <Text>{`${props.ctx.t("Todos", "待办")} ${completed()}/${todos().length}`}</Text>
        </Button>
      </Collapsible>
    </View>
  );
}

export function JobsPanel(props: { ctx: Surface }) {
  const jobs = () => props.ctx.store.transcript().jobs;
  const cursor = cursorFor(() => jobs().length);
  const job = () => jobs()[cursor.current()];
  const pending = signal("");
  const expanded = signal(false);
  const requestKill = () => {
    const item = job();
    if (!item || item.status !== "running") return;
    if (pending() !== item.id) { pending.set(item.id); return; }
    action(props.ctx, "jobs/kill", { jobId: item.id });
    pending.set("");
  };
  const attach = () => {
    const item = job();
    if (!item) return;
    props.ctx.store.quotedText.set([`#${item.id} · ${item.status}`, item.command, ...item.outputTail.split("\n").slice(-10)].join("\n"));
    props.ctx.panel.focusChat();
  };
  bindSurface(
    props.ctx,
    () =>
      pending()
        ? props.ctx.t("k confirm · Esc cancel", "k 确认 · Esc 取消")
        : props.ctx.t("s attach · k kill", "s 引用 · k 终止"),
    (key) => {
      if (key === "k") {
        requestKill();
        return true;
      }
      if (pending()) {
        pending.set("");
        if (key === "escape") return true;
      }
      if (cursor.move(key)) return true;
      if (key === "s") attach();
      else if (key === "enter") expanded.update((v) => !v);
      else return false;
      return true;
    },
  );
  return (
    <View>
      <Section ctx={props.ctx} title={`${props.ctx.t("Jobs", "后台任务")} · ${jobs().length}`} />
      <If when={!jobs().length}>
        <Line dim text={props.ctx.t("No background jobs.", "尚无后台任务。")} />
      </If>
      <Each of={jobs()} key={(j) => j.id}>
        {(j, i) => (
          <View>
            <Row
              ctx={props.ctx}
              label={j().command}
              selected={cursor.current() === i()}
              detail={`${j().status} · ${j().durationMs}ms · exit ${j().exitCode ?? "—"}`}
              run={() => {
                pending.set("");
                cursor.select(i());
              }}
            />
            <If when={cursor.current() === i()}>
              <View class="flex-row">
                <Press ctx={props.ctx} text={props.ctx.t("Attach", "引用")} run={attach} />
                <If when={j().status === "running"}>
                  <Press
                    ctx={props.ctx}
                    danger
                    text={
                      pending() === j().id
                        ? props.ctx.t("Confirm kill", "确认终止")
                        : props.ctx.t("Kill", "终止")
                    }
                    run={requestKill}
                  />
                </If>
              </View>
              <Button
                focusable={false}
                expanded={expanded()}
                onPress={() => expanded.update((v) => !v)}
              >
                <Line
                  dim
                  wrap
                  text={
                    (expanded()
                      ? j().outputTail
                      : j().outputTail.split("\n").slice(-10).join("\n")) ||
                    props.ctx.t("No output", "无输出")
                  }
                />
              </Button>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

export function AgentsPanel(props: { ctx: Surface }) {
  const agents = () => props.ctx.store.transcript().subagents;
  const team = () => props.ctx.store.transcript().team;
  const cursor = cursorFor(() => agents().length);
  const detail = signal(false);
  const current = () => agents()[cursor.current()];
  const send = () => {
    const a = current();
    if (!a) return;
    props.ctx.store.quotedText.set(`${a.role} · ${a.status}\n${a.summary}`);
    props.ctx.panel.focusChat();
  };
  bindSurface(
    props.ctx,
    () =>
      detail()
        ? props.ctx.t("←→ agent · Esc back", "←→ 子代理 · Esc 返回")
        : props.ctx.t("↵ detail · s attach", "↵ 详情 · s 引用"),
    (key) => {
      if (key === "s") send();
      else if (key === "enter" && current()) detail.update((v) => !v);
      else if (detail() && key === "escape") detail.set(false);
      else if (detail() && (key === "left" || key === "right"))
        cursor.move(key === "left" ? "up" : "down");
      else if (!detail()) return cursor.move(key);
      else return false;
      return true;
    },
  );
  return (
    <View>
      <If when={detail() && !!current()}>
        <Press ctx={props.ctx} text={props.ctx.t("Back", "返回")} run={() => detail.set(false)} />
        <Section ctx={props.ctx} title={current()?.role ?? ""} />
        <Line text={`${current()?.model} · ${current()?.tokens} tok`} />
        <Line dim text={`${current()?.id} · ${current()?.status}`} />
        <Line wrap text={current()?.summary ?? ""} />
        <Press ctx={props.ctx} text={props.ctx.t("Attach", "引用")} run={send} />
      </If>
      <If when={!detail() || !current()}>
        <Section
          ctx={props.ctx}
          title={`${props.ctx.t("Agents", "子代理")} · ${agents().length}`}
        />
        <If when={!agents().length}>
          <Line dim text={props.ctx.t("No subagents yet.", "尚无子代理。")} />
        </If>
        <Each of={agents()} key={(a) => a.id}>
          {(a, i) => (
            <Row
              ctx={props.ctx}
              selected={cursor.current() === i()}
              label={`${a().parentId ? "└─ " : "◆ "}${a().role} · ${a().status}`}
              detail={`${a().tokens} tok · ${a().summary}`}
              run={() => {
                cursor.select(i());
                detail.set(true);
              }}
            />
          )}
        </Each>
        <Section ctx={props.ctx} title={props.ctx.t("Team", "团队")} />
        <Switch
          focusable={false}
          checked={team().enabled}
          {...listRow()}
          onChange={({ checked }) => {
            props.ctx.panel.focusPanel();
            action(props.ctx, "team/update", { enabled: checked });
          }}
        >
          <Text>{props.ctx.t("Enable team", "启用团队")}</Text>
        </Switch>
        <Each of={team().members} key={(m) => m.id}>
          {(m) => <Line text={`${m().name} · ${m().role} · ${m().status}`} />}
        </Each>
        <Each of={team().tasks} key={(task) => task.id}>
          {(task) => (
            <Line
              wrap
              text={`[${task().status}] ${task().title} ${task().assignee ?? ""}${task().conflictWarning ? ` ⚠ ${task().conflictWarning}` : ""}`}
            />
          )}
        </Each>
        <Each of={team().messages} key={(msg) => msg.id}>
          {(msg) => <Line dim wrap text={`${msg().from} → ${msg().to}: ${msg().content}`} />}
        </Each>
      </If>
    </View>
  );
}
