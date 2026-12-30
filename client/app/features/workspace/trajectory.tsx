import { Slot } from "../../../inject/slots";
import { List, signal, Text, View } from "nsh";
import { alpha, Badge, colors, Icon, Press, type IconName } from "../../../components/gallery-ui";
import type { TrajectoryStep } from "../../../shared/domain-types";
import { body, card, Empty, note, row, Track, type DetailData } from "./parts";
import { clock, elapsed, tokens, two, type DetailTurn } from "./session-data";

type Props = { model: DetailData; showPrompt: (seq: number) => void };

function stepIcon(s: TrajectoryStep): IconName {
  if (!s.tool) return "spark";
  if (s.tool === "bash") return "terminal";
  if (s.tool === "read") return "file";
  if (s.tool === "grep" || s.tool === "glob") return "search";
  if (s.tool.startsWith("subagent")) return "person";
  if (s.tool === "apply_patch" || s.tool === "edit" || s.tool === "write") return "diff";
  return "controls";
}

function Step(p: { model: DetailData; step: () => TrajectoryStep; turn: () => DetailTurn }) {
  const { model: m, step, turn } = p;
  const expanded = signal(false);
  const tool = () => m.data().tools.get(step().id);
  const start = () => Math.max(0, step().startedAt - turn().start);
  const duration = () => step().status === "running" && step().startedAt ? Math.max(0, m.now() - step().startedAt) : step().durationMs;
  const span = () => Math.max(elapsed(turn(), m.now()) ?? 0, start() + duration());
  const detail = () => [tool()?.argsPreview, tool()?.outputPreview || step().error, step().tokens ? `${tokens(step().tokens)} tokens` : ""].filter(Boolean).join("\n\n");
  const title = () => tool()?.summary || step().label || step().kind;
  const content = () => <>
      <View style={{ width: 24, height: 24, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: alpha(colors.text, .065) }}>
        <Icon name={stepIcon(step())} size={15} tint={colors.text} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={row}>
          <Text style={{ ...body(), flex: 1, numberOfLines: expanded() ? undefined : 1 }}>{title()}</Text>
          <Text style={note()}>{duration() >= 10000 ? clock(duration()) : duration() > 0 ? `${(duration() / 1000).toFixed(1)} s` : "—"}</Text>
        </View>
        <If when={step().status !== "done"}><Text style={note()}>{step().status}</Text></If>
        <If when={span() > 0 && duration() > 0}><Track height={4} start={start() / span()} fraction={duration() / span()} /></If>
      </View>
  </>;
  const header = { ...row, alignItems: "flex-start", paddingVertical: 9, gap: 8 } as const;
  return <View style={{ gap: 6 }}>
    <If when={!!detail()} else={<View style={header}>{content()}</View>}>
      <Press accessibilityLabel={title()} style={header} onPress={() => expanded.update(v => !v)}>
        {content()}
      </Press>
    </If>
    <If when={expanded()}><Text style={{ ...note(), userSelect: "text", marginBottom: 8 }}>{detail()}</Text></If>
  </View>;
}

function TurnCard(p: Props & { turn: () => DetailTurn }) {
  const { turn, model: m } = p;
  const t = m.t;
  const open = signal(turn().endReason == null);
  const toggle = () => open.update(v => !v);
  const show = () => {
    const seq = turn().prompt?.seq;
    if (seq != null) p.showPrompt(seq); else toggle();
  };
  const when = () => {
    const n = turn().turn;
    const label = t(`第 ${n} 轮`, `Turn ${n}`);
    if (!turn().start) return label;
    const d = new Date(turn().start);
    return `${label} · ${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
  };
  const status = () => {
    switch (turn().endReason) {
      case null: return t("进行中", "Running");
      case "error": return t("出错", "Error");
      case "interrupted": return t("已中断", "Interrupted");
      case "aborted": return t("已停止", "Stopped");
      case "max-tokens": return t("达到输出上限", "Output limit");
      default: return "";
    }
  };
  const meta = () => {
    const n = turn().steps.length,
      total = turn().input + turn().output;
    return [n ? t(`${n} 步`, `${n} steps`) : "", total ? `${tokens(total)} tokens` : ""]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <View style={{ ...card(), paddingHorizontal: 16, marginBottom: 12 }}>
      <View style={{ flexDirection: "row" }}>
        <Press onPress={show} style={{ flex: 1, paddingVertical: 14, gap: 7 }}>
          <View style={row}>
            <Text style={{ ...note(), fontWeight: "600", flexShrink: 1 }}>{when()}</Text>
            <If when={status()}>
              <Badge label={status()} />
            </If>
            <View style={{ flex: 1 }} />
            <Text style={note()}>{clock(elapsed(turn(), m.now()))}</Text>
          </View>
          <If when={turn().prompt?.text}>
            <Text style={{ ...body(), fontSize: 15, numberOfLines: 2 }}>{turn().prompt?.text}</Text>
          </If>
          <If when={meta()}>
            <Text style={note()}>{meta()}</Text>
          </If>
        </Press>
        <If when={turn().steps.length}>
          <Press
            onPress={toggle}
            accessibilityLabel={open() ? t("收起", "Collapse") : t("展开步骤", "Show steps")}
            style={{ paddingTop: 16, paddingLeft: 6, paddingRight: 8, marginRight: -10 }}
          >
            <Icon name={open() ? "chevron-up" : "chevron-down"} size={16} tint={colors.muted} />
          </Press>
        </If>
      </View>
      <Slot name="conversation.trajectory.images" store={m.store} owner={{ turn: turn() }} />
      <If when={open() && turn().steps.length > 0}>
        <View style={{ borderTopWidth: 0.5, borderTopColor: colors.line, paddingVertical: 7 }}>
          <Each of={turn().steps} key={(step) => step.id}>
            {(step) => <Step step={step} turn={turn} model={m} />}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function Trajectory(p: Props) {
  const { t, data } = p.model;
  return <If when={data().turns.length} else={<Empty icon="clock" title={t("还没有对话轮次", "No turns yet")}
    hint={t("开始对话后，这里会按轮次显示执行步骤。", "Steps appear here as the conversation progresses.")} />}>
    <List viewport="parent" each={data().turns} keyExtractor={turn => String(turn.startSeq)} estimatedItemSize={116}>
      {turn => <Each of={[turn().startSeq]} key={seq => seq}>{() => <TurnCard model={p.model} showPrompt={p.showPrompt} turn={turn} />}</Each>}
    </List>
  </If>;
}
