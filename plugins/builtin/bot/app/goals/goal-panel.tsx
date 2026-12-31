// DS-Bot e818174f1 src/client/goal.js: GoalPanel and TaskRow. Apache-2.0.
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH replaces DOM elements.
import {
  cleanup,
  computed,
  effect,
  linkedSignal,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  windowSize,
} from "nsh";
import { Button } from "nsh/base";
import { alpha, colors, Icon, Tip } from "../../../../../client/components/gallery-ui";
import { feedback } from "../../../../../client/app/features/sessions/controls";
import { Avatar } from "../avatar/avatar";
import type { ChatProps } from "../contracts";
import type { GoalAction } from "../../shared/goal";
import { isGoalRunning, isTaskReported, type GoalView } from "./goal-model";

const STOP_ARM_MS = 3000;
const accent = "#4d6bfe",
  green = "#00c972",
  star = "#ff9800";
const row = { flexDirection: "row", alignItems: "center" } as const;
const copy = () => ({ fontSize: 13, lineHeight: 18, color: colors.text });
const note = () => ({ fontSize: 12, lineHeight: 18, color: alpha(colors.text, 0.6) });
const evidence = () => ({ ...note(), marginTop: 8, numberOfLines: 3 });
const link = { fontSize: 12, lineHeight: 16, color: accent };

type Stage = GoalView["stages"][number];
function TaskRow(p: { task: Stage["tasks"][number]; working: Set<string>; fallback: string }) {
  const live = () => p.task.status === "working" || (p.task.bot && p.working.has(p.task.bot.id));
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        opacity: p.task.status === "pending" ? 0.55 : 1,
      }}
    >
      <View style={{ marginTop: 1 }}>
        <If when={!!p.task.bot}>
          <Avatar
            target={{ ...p.task.bot!, kind: "bot" }}
            size={20}
            main={false}
            state={live() ? "working" : "idle"}
          />
        </If>
        <If when={isTaskReported(p.task.status)}>
          <View
            style={{
              position: "absolute",
              right: -2,
              bottom: -2,
              borderRadius: 6,
              width: 12,
              height: 12,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: green,
              boxShadow: `0 0 0 1.5px ${colors.surface}`,
            }}
          >
            <Icon name="check" tint={colors.surface} size={9} />
          </View>
        </If>
      </View>
      <Text
        style={{ ...copy(), flexShrink: 1, minWidth: 0 }}
      >{`${p.task.bot?.name ?? p.fallback} ${p.task.task}`}</Text>
    </View>
  );
}

type Props = { chat: ChatProps; view: GoalView; open: boolean };
function Stages(p: {
  view: GoalView;
  selected: number;
  select: (n: number) => void;
  t: ChatProps["t"];
}) {
  const width = signal(0);
  const gap = () =>
    p.view.count > 1
      ? Math.max(1, Math.min(6, (width() - 28 - 8 * p.view.count) / (p.view.count - 1)))
      : 0;
  const size = () =>
    Math.max(
      8,
      Math.min(20, (width() - 28 - (p.view.count - 1) * gap()) / Math.max(1, p.view.count)),
    );
  const mini = () => size() < (p.view.count >= 10 ? 17 : 14);
  const tint = (s: Stage) =>
    s.kind === "passed"
      ? green
      : s.kind === "current"
        ? p.view.status === "paused" || p.view.idle
          ? star
          : accent
        : alpha(colors.text, 0.15);
  const title = (s: Stage) => p.t(`第 ${s.n} 阶段：${s.title}`, `Stage ${s.n}: ${s.title}`);
  return (
    <View
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      accessibilityLabel={p.t("阶段", "Stages")}
      style={{ ...row, gap: gap(), paddingHorizontal: 14, paddingTop: 10, minHeight: 30 }}
    >
      <If when={p.view.count > 1}>
        <View
          style={{
            position: "absolute",
            left: 14 + size() / 2,
            top: 20,
            height: 1,
            width: (size() + gap()) * (p.view.count - 1),
            backgroundColor: alpha(colors.text, 0.15),
          }}
        />
      </If>
      <Each of={p.view.stages} key={(s) => s.n}>
        {(s, i) => (
          <Button
            testID={`bot-goal-stage-${s().n}`}
            accessibilityLabel={title(s())}
            tooltip={<Tip label={title(s())} />}
            accessibilityState={{ selected: p.selected === i() }}
            onPress={() => p.select(i())}
            {...feedback()}
            hitSlop={2}
            style={{
              width: size(),
              height: size(),
              borderRadius: size() / 2,
              borderWidth: 1.5,
              borderColor: tint(s()),
              backgroundColor: s().kind === "passed" ? green : colors.surface,
              alignItems: "center",
              justifyContent: "center",
              boxShadow:
                p.selected === i() && p.view.at !== i() ? `0 0 0 1.5px ${colors.text}` : undefined,
            }}
          >
            <If when={!mini()}>
              <If
                when={s().kind === "passed"}
                else={
                  <Text
                    style={{
                      fontSize: 10,
                      lineHeight: 11,
                      fontWeight: s().kind === "current" ? "600" : "400",
                      color: s().kind === "current" ? tint(s()) : colors.muted,
                    }}
                  >
                    {s().n}
                  </Text>
                }
              >
                <Icon name="check" size={Math.min(12, size() * 0.7)} tint={colors.surface} />
              </If>
            </If>
          </Button>
        )}
      </Each>
    </View>
  );
}

export function GoalPanel(p: Props) {
  const { t } = p.chat;
  const goal = () => p.view.goal;
  const busy = signal(false);
  const identity = computed(() => JSON.stringify([p.chat.scope, p.view.roomId, goal().id]));
  const position = computed(() =>
    JSON.stringify([identity(), p.open, p.view.status, goal().current]),
  );
  // A team refresh replaces the entire view. Only a new position resets a manual selection.
  const selected = linkedSignal(() => {
    position();
    return untracked(() => p.view.at);
  });
  const armed = linkedSignal(() => {
    position();
    return false;
  });
  const checks = linkedSignal(() => {
    if (p.open) identity();
    return false;
  });
  const stage = (): Stage | undefined => p.view.stages[selected()];
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  effect(() => {
    if (!armed()) return;
    const timer = setTimeout(() => armed.set(false), STOP_ARM_MS);
    return () => clearTimeout(timer);
  });
  const disabled = () => busy() || p.chat.readOnly || !p.open;
  async function control(action: GoalAction | "stopWork") {
    if (disabled() || p.chat.target.kind !== "room" || p.chat.target.id !== p.view.roomId) return;
    if (action === "stop" && !armed()) {
      armed.set(true);
      return;
    }
    const key = identity();
    busy.set(true);
    armed.set(false);
    try {
      if (action === "stopWork") await p.chat.api.stop(p.chat.target);
      else await p.chat.api.goalControl(p.view.roomId, goal().id, action);
    } catch (error) {
      if (!disposed && identity() === key) p.chat.report(error);
    } finally {
      if (!disposed) {
        busy.set(false);
        if (identity() === key) p.chat.refresh();
      }
    }
  }
  const hasChecks = () =>
    goal().objective !== undefined ||
    goal().acceptance !== undefined ||
    !!goal().constraints?.length;
  const rework = () => {
    const s = stage(),
      admin = p.view.admin;
    if (!s?.feedback || !s.reworks || selected() !== p.view.at) return "";
    return s.reworks > 1
      ? t(
          `${admin} 已打回 ${s.reworks} 次，最近一次：${s.feedback}`,
          `Sent back ${s.reworks} times by ${admin}. Last time: ${s.feedback}`,
        )
      : t(`${admin} 打回重做：${s.feedback}`, `Sent back by ${admin}: ${s.feedback}`);
  };
  const soft = (danger = false) =>
    ({
      height: 28,
      paddingHorizontal: 12,
      borderRadius: 14,
      justifyContent: "center",
      backgroundColor: danger && armed() ? alpha(colors.danger, 0.1) : alpha(colors.text, 0.06),
      opacity: disabled() ? 0.5 : 1,
    }) as const;
  const buttonText = () => ({ fontSize: 12, fontWeight: "500", color: colors.text }) as const;
  const height = () => Math.min(520, windowSize().height * 0.62);
  return (
    <View
      testID="bot-goal-panel"
      accessibilityLabel={p.view.title}
      style={{ maxHeight: height(), overflow: "hidden" }}
    >
      <Scroll style={{ minHeight: 0, flexShrink: 1, maxHeight: height() - 40 }}>
        <If when={p.view.status !== "drafting"}>
          <Stages view={p.view} selected={selected()} select={selected.set} t={t} />
        </If>
        <View style={{ paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14 }}>
          <If when={p.view.status === "drafting" && !!goal().brief}>
            <Text style={copy()}>{goal().brief}</Text>
          </If>
          <If when={p.view.status !== "drafting" && !stage()}>
            <If when={!!goal().summary}>
              <Text style={copy()}>{goal().summary}</Text>
            </If>
            <If when={!!goal().evidence}>
              <Text style={evidence()}>{goal().evidence}</Text>
            </If>
            <If when={p.view.status === "stopped" && !!goal().reason}>
              <Text style={evidence()}>{goal().reason}</Text>
            </If>
          </If>
          <If when={!!stage() && p.view.status !== "drafting"}>
            <View style={{ ...row, gap: 8 }}>
              <Text style={{ ...copy(), flex: 1, fontWeight: "600" }}>{stage()?.title}</Text>
              <If when={selected() !== p.view.at && p.view.at >= 0}>
                <Button
                  {...feedback()}
                  testID="bot-goal-current"
                  onPress={() => selected.set(p.view.at)}
                >
                  <Text style={link}>{t("回到当前阶段", "Back to current stage")}</Text>
                </Button>
              </If>
            </View>
            <If when={!!stage()?.acceptance}>
              <Text style={{ ...note(), marginTop: 2 }}>
                {t(`完成标准：${stage()?.acceptance}`, `Done when: ${stage()?.acceptance}`)}
              </Text>
            </If>
            <If when={!!rework()}>
              <Text
                style={{
                  ...copy(),
                  fontSize: 12,
                  marginTop: 8,
                  borderRadius: 8,
                  paddingVertical: 6,
                  paddingHorizontal: 10,
                  backgroundColor: alpha(star, 0.1),
                }}
              >
                {rework()}
              </Text>
            </If>
            <If when={stage()?.status === "passed" && stage()?.evidence !== undefined}>
              <Text style={evidence()}>
                {t(`通过的依据：${stage()?.evidence}`, `Evidence: ${stage()?.evidence}`)}
              </Text>
            </If>
            <If when={!!stage()?.tasks.length}>
              <View style={{ gap: 8, marginTop: 12 }}>
                <Each of={stage()?.tasks}>
                  {(task) => (
                    <TaskRow
                      task={task()}
                      working={p.view.working}
                      fallback={t("一个 Bot", "a Bot")}
                    />
                  )}
                </Each>
              </View>
            </If>
          </If>
        </View>
        <If when={checks() && hasChecks()}>
          <View style={{ gap: 10, paddingHorizontal: 14, paddingBottom: 10 }}>
            <Each
              of={[
                { label: t("目标", "Objective"), text: goal().objective },
                { label: t("验收方法", "Done when"), text: goal().acceptance },
                {
                  label: t("约束", "Rules"),
                  text: goal()
                    .constraints?.map((r) => `• ${r}`)
                    .join("\n"),
                },
              ].filter((section) => section.text)}
            >
              {(section) => (
                <View style={{ gap: 4 }}>
                  <Text style={{ ...note(), fontWeight: "600" }}>{section().label}</Text>
                  <Text style={copy()}>{section().text}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </Scroll>
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: 6,
          minHeight: 40,
          paddingVertical: 6,
          paddingHorizontal: 8,
          borderTopWidth: 0.5,
          borderColor: alpha(colors.text, 0.08),
          flexShrink: 0,
        }}
      >
        <If when={hasChecks()}>
          <Button
            {...feedback()}
            testID="bot-goal-checks"
            accessibilityState={{ expanded: checks() }}
            onPress={() => checks.update((v) => !v)}
            style={{ ...row, gap: 4, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 6 }}
          >
            <Icon name={checks() ? "chevron-up" : "chevron-down"} tint={colors.muted} size={14} />
            <Text style={note()}>{t("目标与验收", "Goal and checks")}</Text>
          </Button>
        </If>
        <View style={{ ...row, flexWrap: "wrap", gap: 6, marginLeft: "auto", flexShrink: 1 }}>
          <If when={p.view.status === "paused" && p.view.working.size > 0}>
            <Button
              {...feedback()}
              testID="bot-goal-stop-work"
              disabled={disabled()}
              onPress={() => void control("stopWork")}
            >
              <Text style={link}>{t("同时停止当前工作", "Stop current work too")}</Text>
            </Button>
          </If>
          <If
            when={isGoalRunning(p.view.status)}
            else={
              <Button
                {...feedback()}
                testID="bot-goal-clear"
                disabled={disabled()}
                onPress={() => void control("clear")}
                style={soft()}
              >
                <Text style={buttonText()}>
                  {p.view.status === "drafting" ? t("取消", "Cancel") : t("清空", "Clear")}
                </Text>
              </Button>
            }
          >
            <Button
              {...feedback()}
              testID="bot-goal-pause-resume"
              disabled={disabled()}
              onPress={() => void control(p.view.status === "active" ? "pause" : "resume")}
              style={soft()}
            >
              <Text style={buttonText()}>
                {p.view.status === "active" ? t("暂停", "Pause") : t("继续", "Resume")}
              </Text>
            </Button>
            <Button
              {...feedback()}
              testID="bot-goal-stop"
              disabled={disabled()}
              onPress={() => void control("stop")}
              style={soft(true)}
            >
              <Text style={{ ...buttonText(), color: colors.danger }}>
                {armed() ? t("确认终止？", "Stop the goal?") : t("停止", "Stop")}
              </Text>
            </Button>
          </If>
        </View>
      </View>
    </View>
  );
}
