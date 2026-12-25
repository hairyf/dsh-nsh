import { Clipboard, computed, signal, View } from "nsh";
import type { BtwThread } from "../../../shared/domain-types";
import { action, bindSurface, cursorFor, Editor, Line, Meter, Press, Row, Section, type Surface } from "./surface";

export function BtwPanel(props: { ctx: Surface }) {
  const draft = signal("");
  const fresh = signal(false);
  const turns = computed(() => props.ctx.store.transcript().btwThreads.flatMap(thread => thread.turns.map(turn => ({ turn, thread }))));
  const cursor = cursorFor(() => turns().length);
  cursor.select(turns().length - 1);
  const current = () => turns()[cursor.current()];
  let edit: (() => void) | undefined;
  const newTopic = () => { fresh.set(true); edit?.(); };
  const submit = () => {
    const question = draft().trim();
    if (!question) return;
    const reply = action(props.ctx, "btw/ask", { question, threadId: fresh() ? undefined : current()?.thread.id }) as BtwThread | null;
    if (!reply) return;
    draft.set("");
    fresh.set(false);
    const last = reply.turns[reply.turns.length - 1];
    cursor.select(turns().findIndex(item => item.turn.id === last?.id));
  };
  const quote = () => {
    const turn = current()?.turn;
    return turn ? `BTW · ${turn.question}\n${turn.answer}` : "";
  };
  const attach = () => { if (quote()) props.ctx.store.quotedText.set(props.ctx.store.quotedText() === quote() ? null : quote()); };
  const copy = () => {
    const text = current()?.turn.answer || [...turns()].reverse().find(item => item.turn.answer)?.turn.answer;
    if (!text) return;
    const fail = () => props.ctx.store.showNotice("BTW", props.ctx.t("Could not copy answer.", "无法复制回答。"), "warning");
    void Clipboard.writeText(text).then(result => {
      if (result === "failed") fail();
      else props.ctx.store.showNotice("BTW", result === "written" ? props.ctx.t("Copied answer.", "回答已复制。") : props.ctx.t("Copy requested.", "已请求复制。"));
    }, fail);
  };
  bindSurface(props.ctx, () => props.ctx.t("↵ ask · n new · s attach · c copy", "↵ 提问 · n 新话题 · s 引用 · c 复制"), key => {
    if (key === "n") newTopic();
    else if (key === "s") attach();
    else if (key === "c") copy();
    else if (key === "enter" || key === "tab" || (key === "down" && cursor.current() >= turns().length - 1)) edit?.();
    else if (cursor.move(key)) fresh.set(false);
    else return false;
    return true;
  });
  return <View>
    <Each of={turns()} key={item => item.turn.id}>{(item, i) => (
      <View>
        <If when={i() === 0 || item().thread.id !== turns()[i() - 1]?.thread.id}><Section ctx={props.ctx} title={item().thread.title} /></If>
        <Row ctx={props.ctx} selected={cursor.current() === i()} label={item().turn.question} run={() => { cursor.select(i()); fresh.set(false); }} />
        <If when={cursor.current() === i()}>
          <Line wrap text={item().turn.answer} />
          <View class="flex-row">
            <Press ctx={props.ctx} text={props.ctx.store.quotedText() === quote() ? props.ctx.t("Detach", "撤回") : props.ctx.t("Attach", "引用")} run={attach} />
            <Press ctx={props.ctx} text={props.ctx.t("Copy", "复制")} run={copy} />
          </View>
        </If>
      </View>
    )}</Each>
    <Section ctx={props.ctx} title={fresh() || !current() ? props.ctx.t("New topic", "新话题") : props.ctx.t("Follow up", "继续追问")} />
    <Editor ctx={props.ctx} testID="tui-panel-btw-input" register={focus => { edit = focus; }} placeholder={props.ctx.t("Ask on the side…", "不写入主对话…")}
      value={draft()} onChange={v => draft.set(v)} submit={submit} label={props.ctx.t("Ask", "提问")} />
    <If when={!fresh() && !!current()}><Press ctx={props.ctx} text={props.ctx.t("New topic", "新话题")} run={newTopic} /></If>
  </View>;
}

export { TrajectoryPanel } from "./trace-panel";

export function TimelinePanel(props: { ctx: Surface }) {
  const plan = () => props.ctx.store.transcript().timeline;
  const reports = signal(false);
  const cursor = cursorFor(() => reports() ? plan().reports.length : plan().tasks.length);
  const task = () => plan().tasks[cursor.current()];
  const expanded = signal("");
  const mode = signal<"browse" | "priority" | "note" | "confirm">("browse");
  const target = signal("");
  const tree = signal<string | null>(null);
  const note = signal("");
  const cancel = () => mode.set("browse");
  const edit = (kind: string, args: Record<string, unknown> = {}) => {
    if (mode() !== "browse" && plan().activePlanId !== tree()) { cancel(); return; }
    if (action(props.ctx, "timeline/edit", { action: kind, tree: plan().activePlanId, ...args })) cancel();
  };
  const choose = (kind: "priority" | "note" | "confirm") => {
    if (kind !== "confirm" && !task()) return;
    tree.set(plan().activePlanId);
    target.set(task()?.id ?? "");
    note.set(task()?.note ?? "");
    mode.set(kind);
  };
  const priority = (p: number) => edit("priority", { taskId: target(), priority: p });
  const pause = () => edit(plan().paused ? "resume" : "pause");
  const switchView = () => { cancel(); reports.update(v => !v); cursor.select(0); expanded.set(""); props.ctx.scroll(-Infinity); };
  const expand = () => expanded.set(expanded() === task()?.id ? "" : task()?.id ?? "");
  const loaded = () => !!plan().activePlanId || !!plan().tasks.length;
  bindSurface(props.ctx, () => mode() !== "browse" ? props.ctx.t("Esc cancel", "Esc 取消") : props.ctx.t("Tab reports · a note · p priority", "Tab 报告 · a 备注 · p 优先级"), key => {
    if (mode() !== "browse") {
      if (mode() === "confirm" && key === "d") edit("remove");
      else if (mode() === "priority" && /^[0-3]$/.test(key)) priority(Number(key));
      else if (mode() === "confirm" || key === "escape") cancel();
      return true;
    }
    if (cursor.move(key, Math.max(1, props.ctx.rows() - 3))) return true;
    if (key === "tab") switchView();
    else if (reports() || !loaded()) return false;
    else if (key === "enter") expand();
    else if (key === "a") choose("note");
    else if (key === "p") choose("priority");
    else if (key === "space") pause();
    else if (key === "d") choose("confirm");
    else return false;
    return true;
  });
  return <View>
    <Line bold wrap text={plan().planTitle || props.ctx.t("Timeline", "时间线")} />
    <Line dim text={`${plan().progressPercent}% · ${plan().tasks.length} ${props.ctx.t("tasks", "项任务")}`} />
    <Meter value={plan().progressPercent} label={props.ctx.t("Progress", "进度")} />
    <View class="flex-row flex-wrap">
      <Press ctx={props.ctx} text={reports() ? props.ctx.t("Tasks", "任务") : props.ctx.t("Reports", "报告")} run={switchView} />
      <If when={loaded() && !reports()}>
        <Press ctx={props.ctx} text={plan().paused ? props.ctx.t("Resume", "继续") : props.ctx.t("Pause", "暂停")} run={pause} />
        <Press ctx={props.ctx} text={props.ctx.t("Remove", "移除")} run={() => choose("confirm")} />
      </If>
    </View>
    <If when={mode() === "confirm"}>
      <Line wrap text={props.ctx.t("Remove the entire plan? Press d again.", "确定移除整个计划？再次按 d。")} />
      <View class="flex-row"><Press ctx={props.ctx} text={props.ctx.t("Confirm", "确认")} run={() => edit("remove")} /><Press ctx={props.ctx} text={props.ctx.t("Cancel", "取消")} run={cancel} /></View>
    </If>
    <If when={reports()}>
      <If when={!plan().reports.length}><Line dim text={props.ctx.t("No reports yet.", "尚无报告。")} /></If>
      <Each of={plan().reports}>{(report, i) => <View>
        <Row ctx={props.ctx} label={`#${i() + 1}`} selected={i() === cursor.current()} run={() => cursor.select(i())} />
        <Line wrap text={report()} />
      </View>}</Each>
    </If>
    <If when={!reports()}>
      <If when={!plan().tasks.length}><Line dim text={props.ctx.t("No tasks yet.", "尚无任务。")} /></If>
      <Each of={plan().tasks} key={row => row.id}>{(row, i) => (
        <View>
          <Row ctx={props.ctx} label={`${row().parentId ? "└─ " : ""}${row().priority == null ? "" : `P${row().priority} `}[${row().status}] ${row().title}`}
            selected={i() === cursor.current()} run={() => { cancel(); cursor.select(i()); expand(); }} />
          <If when={expanded() === row().id}><Line wrap text={`${row().title}\n${row().note || "—"}`} /></If>
          <If when={cursor.current() === i() && mode() === "browse"}>
            <View class="flex-row"><Press ctx={props.ctx} text={props.ctx.t("Note", "备注")} run={() => choose("note")} /><Press ctx={props.ctx} text={props.ctx.t("Priority", "优先级")} run={() => choose("priority")} /></View>
          </If>
          <If when={target() === row().id && mode() === "priority"}>
            <View class="flex-row"><Each of={[0, 1, 2, 3]}>{p => <Press ctx={props.ctx} text={`P${p()}`} run={() => priority(p())} />}</Each></View>
          </If>
          <If when={target() === row().id && mode() === "note"}>
            <Editor ctx={props.ctx} testID="tui-panel-task-note" focus placeholder={props.ctx.t("Note", "备注")} value={note()} onChange={v => note.set(v)}
              submit={() => edit("annotate", { taskId: target(), note: note() })} label={props.ctx.t("Save", "保存")} />
          </If>
        </View>
      )}</Each>
    </If>
  </View>;
}
