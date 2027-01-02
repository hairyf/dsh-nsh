import { Slot } from "../../../inject/slots";
import { shortPath } from "../../../components/native/path-label";
import { AgentStatus } from "./agent-status";
import { computed, signal, Text, View } from "nsh";
import { Badge, Button, colors, Icon, Press } from "../../../components/gallery-ui";
import type { BackgroundJob, TodoItem } from "../../../shared/domain-types";
import { body, card, Empty, Figures, Group, note, row, Track, type DetailData } from "./parts";
import { clock, liveJob, tokens } from "./session-data";

type Props = { model: DetailData };
const done = (v: TodoItem) => v.status === "done" || v.status === "completed";
const active = (v: TodoItem) =>
  v.status === "in_progress" || v.status === "in-progress" || v.status === "running";

export function Todos(p: {
  title: string;
  items: (TodoItem & { note?: string; parentId?: string | null })[];
}) {
  const count = () => p.items.filter(done).length;
  return (
    <Group
      title={p.title}
      trailing={
        <View style={row}>
          <Text style={note()}>{`${count()}/${p.items.length}`}</Text>
          <View style={{ width: 64 }}>
            <Track height={4} fraction={count() / p.items.length} />
          </View>
        </View>
      }
    >
      <View style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
        <Each of={p.items} key={(item) => item.id}>
          {(item) => (
            <View
              style={{
                ...row,
                gap: 14,
                paddingVertical: 10,
                paddingLeft: item().parentId ? 20 : 4,
              }}
            >
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: done(item()) || active(item()) ? colors.text : colors.faint,
                  backgroundColor: done(item()) ? colors.text : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <If when={done(item())}>
                  <Icon name="check" size={13} tint={colors.background} />
                </If>
                <If when={active(item())}>
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      borderWidth: 1,
                      borderColor: colors.text,
                    }}
                  />
                </If>
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    ...body(),
                    color: active(item()) ? colors.text : colors.muted,
                    fontWeight: active(item()) ? "600" : "400",
                  }}
                >
                  {item().title}
                </Text>
                <If when={item().note}>
                  <Text style={note()}>{item().note}</Text>
                </If>
                <If when={!done(item()) && !active(item()) && item().status !== "pending"}>
                  <Text style={note()}>{item().status}</Text>
                </If>
              </View>
            </View>
          )}
        </Each>
      </View>
    </Group>
  );
}

export function Progress(p: Props) {
  const { store, t } = p.model;
  const chat = store.conversation;
  const goal = () => chat().goal;
  const phase = () =>
    goal().paused
      ? t("已暂停", "Paused")
      : goal().phase === "active" || (!goal().phase && goal().active)
        ? t("进行中", "In progress")
        : goal().phase;
  return (
    <View style={{ gap: 24 }}>
      <If when={goal().objective}>
        <Group title={t("目标", "Goal")}>
          <View style={{ padding: 16, gap: 14 }}>
            <Text style={{ ...body(), fontSize: 15, lineHeight: 24, userSelect: "text" }}>
              {goal().objective}
            </Text>
            <If when={phase()}>
              <View style={row}>
                <Icon name="flag" size={18} tint={colors.text} />
                <Text style={body()}>{phase()}</Text>
              </View>
            </If>
          </View>
        </Group>
      </If>
      <If when={chat().planMode}>
        <View style={{ ...card(), ...row, padding: 16 }}>
          <Icon name="lists" size={18} tint={colors.text} />
          <Text style={body()}>{t("计划模式", "Plan mode")}</Text>
        </View>
      </If>
      <Slot name="conversation.session.panel.progress" store={store}>
        <If when={!goal().objective && !chat().planMode && !chat().todos.length}>
          <Empty
            icon="checkbox"
            title={t("还没有目标或待办", "No goal or to-dos yet")}
            hint={t(
              "对话中的目标和待办会显示在这里。",
              "Goals and to-dos for this chat will appear here.",
            )}
          />
        </If>
      </Slot>
      <If when={chat().todos.length}>
        <Todos title={t("待办", "To-dos")} items={chat().todos} />
      </If>
    </View>
  );
}

export function Context(p: Props) {
  const { store, data, t } = p.model;
  const chat = store.transcript, usage = () => chat().metrics, ctx = () => chat().context;
  const recent = computed(() => data().turns.filter(turn => turn.input + turn.output > 0).slice(0,12));
  const peak = () => Math.max(...recent().map(turn => turn.input + turn.output));
  const portions = () => [[t("系统", "System"), ctx().systemTokens], [t("工具", "Tools"), ctx().toolTokens], [t("消息", "Messages"), ctx().promptTokens],
    [t("助手", "Assistant"), ctx().assistantTokens], [t("思考", "Thinking"), ctx().thinkingTokens]]
    .filter(([,n]) => n).map(([label,n]) => `${label} ${tokens(Number(n))}`).join(" · ");
  const figures = () => {
    const m = usage();
    const values = [[tokens(m.inputTokens), t("累计输入", "Input")], [tokens(m.outputTokens), t("输出", "Output")]];
    if (m.inputTokens) values.push([`${Math.round(m.cacheHitRate)}%`, t("缓存命中", "Cache hit")]);
    if (m.tpsAvg > 0) values.push([String(Math.round(m.tpsAvg)), t("tokens/秒", "tokens/s")]);
    return values;
  };
  const price = () => {
    const {costCny, costUsd} = usage();
    return [costCny != null ? `¥${costCny.toFixed(4)}` : "", costUsd != null ? `$${costUsd.toFixed(4)}` : ""].filter(Boolean).join(" · ");
  };
  return <>
    <Group title={t("上下文", "Context")}>
      <View style={{ padding: 16, gap: 9 }}>
        <Text style={note()}>{t("上次请求", "Last request")}</Text>
        <View style={row}>
          <Text style={{ fontSize: 20, fontWeight: "600", color: colors.text, flex: 1 }}>{ctx().maxTokens ? `${Math.round(ctx().percent)}%` : "—"}</Text>
          <Text style={note()}>{`${tokens(ctx().totalTokens)} / ${ctx().maxTokens ? tokens(ctx().maxTokens) : "—"}`}</Text>
        </View>
        <If when={ctx().maxTokens}><Track fraction={ctx().percent / 100} /></If>
        <If when={portions()}><Text style={note()}>{portions()}</Text>
          <Text style={note()}>{t("分项单独估算，合计可能略有出入", "Categories are estimated separately and may not add up.")}</Text>
        </If>
      </View>
    </Group>
    <Group title={t("本对话", "This chat")}>
      <View style={{ padding: 16, gap: 10 }}>
        <Figures values={figures()} small />
        <Text style={note()}>{t(`共 ${chat().turns.length} 轮 · 输入含缓存命中`, `${chat().turns.length} turns · Input includes cache hits`)}</Text>
        <If when={price()}><Text style={body()}>{price()}</Text></If>
        <Text style={{ ...note(), userSelect: "text" }}>{[chat().model, store.choiceName("effort", chat().effort), store.choiceName("preset", chat().preset), store.choiceName("permission", chat().permission), shortPath(chat().cwd ?? "")].filter(Boolean).join(" · ")}</Text>
      </View>
    </Group>
    <If when={recent().length}><Group title={t("每轮用量", "Usage per turn")}>
      <Each of={recent()} key={item => item.startSeq}>{turn => <View style={{ paddingHorizontal: 16, paddingVertical: 10, gap: 3 }}>
        <View style={row}>
          <Text style={note()}>{t(`第 ${turn().turn} 轮`, `Turn ${turn().turn}`)}</Text>
          <View style={{ flex: 1 }}><Track fraction={(turn().input + turn().output) / peak()} /></View>
          <Text style={note()}>{tokens(turn().input + turn().output)}</Text>
          <If when={turn().input}><Text style={note()}>{`${t("命中", "Hit")} ${Math.round(100 * turn().cache / turn().input)}%`}</Text></If>
        </View>
        <If when={turn().durationMs != null}><Text style={note()}>{clock(turn().durationMs ?? null)}</Text></If>
      </View>}</Each>
    </Group></If>
  </>;
}

export function Jobs(p: Props) {
  const { store, t, now } = p.model;
  const chat = store.transcript;
  const jobs = computed(() =>
    [...chat().jobs].sort(
      (a, b) => Number(liveJob(b)) - Number(liveJob(a)) || b.startedAt - a.startedAt,
    ),
  );
  const confirming = signal("");
  const stop = (job: BackgroundJob) => {
    confirming.set("");
    const result = store.call<boolean>("jobs/kill", { sessionId: chat().sessionId, jobId: job.id });
    if (result === null) return;
    // A kill acknowledgement is only a request. Keep the host's live state.
    store.showNotice(
      job.description ?? job.command,
      result ? t("已请求停止", "Stop requested") : t("任务已结束", "Job already finished"),
    );
    store.refreshActiveTranscript();
  };
  return (
    <>
      <If when={chat().jobsError}>
        <Empty
          icon="diagnostics"
          title={t("读取后台任务失败", "Could not load jobs")}
          hint={chat().jobsError ?? ""}
        />
      </If>
      <If when={!chat().jobsError && !jobs().length}>
        <Empty icon="terminal" title={t("没有后台任务", "No background jobs")} />
      </If>
      <Each of={jobs()} key={(job) => job.id}>
        {(job) => (
          <View style={{ ...card(), padding: 16, gap: 8 }}>
            <View style={row}>
              <Badge label={job().status} />
              <Text style={{ ...note(), flex: 1 }}>{job().kind}</Text>
              <Text style={note()}>
                {clock(
                  liveJob(job()) && job().startedAt
                    ? Math.max(0, now() - job().startedAt)
                    : job().durationMs,
                )}
              </Text>
            </View>
            <Text style={{ ...body(), userSelect: "text" }}>
              {job().description ?? job().command}
            </Text>
            <If when={job().description}>
              <Text style={{ ...note(), userSelect: "text" }}>{job().command}</Text>
            </If>
            <Each
              of={[
                job().progress,
                job().detail,
                job().outputTail,
                job().exitCode != null ? `Exit ${job().exitCode}` : "",
              ].filter(Boolean)}
            >
              {(line) => <Text style={{ ...note(), userSelect: "text" }}>{line()}</Text>}
            </Each>
            <If when={job().status === "running" && !chat().jobsError}>
              <View style={{ ...row, justifyContent: "flex-end" }}>
                <If
                  when={confirming() === job().id}
                  else={
                    <Button
                      size="small"
                      variant="secondary"
                      label={t("停止", "Stop")}
                      onPress={() => confirming.set(job().id)}
                    />
                  }
                >
                  <Button
                    size="small"
                    variant="ghost"
                    label={t("取消", "Cancel")}
                    onPress={() => confirming.set("")}
                  />
                  <Button
                    size="small"
                    label={t("确认停止", "Confirm stop")}
                    onPress={() => stop(job())}
                  />
                </If>
              </View>
            </If>
          </View>
        )}
      </Each>
    </>
  );
}

export function Subagents(p: Props & {openAgent?:(id:string)=>void}) {
  const { store, t, data } = p.model;
  const expanded = signal("");
  return <>
    <If when={!store.transcript().subagents.length && !data().dispatches.length}><Empty icon="person" title={t("还没有子代理", "No subagents yet")} /></If>
    <Each of={store.transcript().subagents} key={agent => agent.id}>{agent => {
      const content = () => <>
        <View style={row}><AgentStatus status={agent().status} />
          <Text style={{ ...body(), flex: 1 }}>{agent().role || agent().name || agent().id}</Text>
          <If when={!!p.openAgent}><Icon name="chevron" size={16} tint={colors.muted}/></If>
        </View>
        <If when={!!agent().model || !!agent().tokens}><Text style={note()}>{[agent().model, agent().tokens ? `${tokens(agent().tokens)} tokens` : ""].filter(Boolean).join(" · ")}</Text></If>
        <If when={agent().summary}><Text style={{ ...body(), userSelect: "text" }}>{agent().summary}</Text></If>
      </>;
      const style = () => ({ ...card(), padding: 16, gap: 8 });
      const testID = () => 'open-agent-' + agent().id;
      return <If when={!!p.openAgent} else={<View testID={testID()} style={style()}>{content()}</View>}>
        <Press testID={testID()} style={style()} onPress={() => p.openAgent?.(agent().id)}>
          {content()}
        </Press>
      </If>;
    }}</Each>
    <If when={data().dispatches.length}><Group title={t("委派记录", "Delegations")}>
      <Each of={data().dispatches} key={call => `${call.callSeq}-${call.callId}`}>{call => <View style={{ padding: 14, gap: 8 }}>
        <Press style={row} onPress={() => expanded.update(id => id === `${call().callSeq}-${call().callId}` ? "" : `${call().callSeq}-${call().callId}`)}>
          <Text style={{ ...body(), flex: 1 }}>{call().summary || call().name}</Text>
          <Badge label={call().status} />
          <Icon name={expanded() === `${call().callSeq}-${call().callId}` ? "chevron-down" : "chevron"} size={15} tint={colors.muted} />
        </Press>
        <If when={expanded() === `${call().callSeq}-${call().callId}`}>
          <Text style={{ ...note(), userSelect: "text" }}>{[call().argsPreview, call().outputPreview].filter(Boolean).join("\n\n")}</Text>
        </If>
      </View>}</Each>
    </Group></If>
  </>;
}
