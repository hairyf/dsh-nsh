// Copied and adapted from DS-Bot e818174f1 src/client/goal-model.js and header.js.
// Copyright 2026 Fei2411 and the DS Bot contributors. Apache-2.0.
import type { Member } from "../api";
import type { ChatProps, Translate } from "./contracts";

export type GoalAction = "pause" | "resume" | "stop" | "clear";
type GoalTask = {
  botId: string;
  task: string;
  status: "pending" | "working" | "reported" | "done";
};
type Stage = {
  title: string;
  acceptance?: string;
  status: "active" | "pending" | "passed";
  tasks?: GoalTask[];
  evidence?: string;
  reworks?: number;
  feedback?: string;
};
export type Goal = {
  id: string;
  status: "drafting" | "active" | "paused" | "stopped" | "complete";
  title?: string;
  current: number;
  stages?: Stage[];
  idle?: boolean;
  brief?: string;
  summary?: string;
  evidence?: string;
  reason?: string;
  objective?: string;
  acceptance?: string;
  constraints?: string[];
};

const REPORTED = new Set(["reported", "done"]);
const RUNNING = new Set(["active", "paused"]);
export const isTaskReported = (status: string) => REPORTED.has(status);
export const isGoalRunning = (status: string) => RUNNING.has(status);

// Header selection follows the group, not the active part/session. A fresh state can
// remove the goal even if a previously selected target still contains the old one.
export function goalFor({ team, target, t }: Pick<ChatProps, "team" | "target" | "t">) {
  if (target.kind !== "room") return null;
  const room = team.rooms?.find((r) => r.id === target.id);
  if (!room?.goal) return null;
  const roster = new Map(team.bots.map((bot) => [bot.id, bot]));
  const roomWork = team.work?.rooms?.[room.id] ?? [];
  return {
    ...goalView(room.goal, roster, roomWork, t),
    roomId: room.id,
    roomName: room.name,
    admin: (room.admin && roster.get(room.admin)?.name) || t("一个 Bot", "a Bot"),
    goal: room.goal,
  };
}
export type GoalView = NonNullable<ReturnType<typeof goalFor>>;

function goalView(
  goal: Goal,
  roster: Map<string, Member>,
  roomWork: { botId: string }[],
  t: Translate,
) {
  const stages = goal.stages ?? [];
  const count = stages.length;
  const at = goal.current;
  const current = isGoalRunning(goal.status) ? stages[at] : undefined;
  const checking =
    current !== undefined && (current.tasks ?? []).every((task) => isTaskReported(task.status));
  // The capsule counts the stage the goal is at, not the stages done.
  const number =
    goal.status === "drafting"
      ? undefined
      : goal.status === "stopped"
        ? stages.filter((stage) => stage.status === "passed").length
        : current !== undefined
          ? at + 1
          : count;
  const barLabel =
    goal.status === "drafting"
      ? t("正在和你对齐目标", "Aligning the goal with you")
      : goal.status === "stopped"
        ? t("已终止", "Stopped")
        : goal.status === "complete"
          ? t("已达成", "Goal reached")
          : goal.status === "paused"
            ? current
              ? t(`已暂停 · ${current.title}`, `Paused · ${current.title}`)
              : t("已暂停", "Paused")
            : goal.idle === true
              ? current
                ? t(`等你 · ${current.title}`, `Waiting for you · ${current.title}`)
                : t("等你处理", "Waiting for you")
              : current === undefined
                ? t("总验收", "Final check")
                : checking
                  ? t(`验收中 · ${current.title}`, `Checking · ${current.title}`)
                  : current.title;
  const segments = stages.map((stage, i) =>
    stage.status === "passed"
      ? "done"
      : i === at && goal.status === "paused"
        ? "paused"
        : i === at && goal.status === "active"
          ? checking
            ? "checking"
            : "current"
          : "todo",
  );
  // A member at work in this room shows as working even before its task does.
  const working = new Set(roomWork.map((entry) => entry.botId));
  const seen = new Set<string>();
  const faces = (current?.tasks ?? []).flatMap((task) => {
    const bot = roster.get(task.botId);
    if (seen.has(task.botId) || bot === undefined) return [];
    seen.add(task.botId);
    return [{ bot, working: working.has(task.botId) || task.status === "working" }];
  });
  const stageViews = stages.map((stage, i) => ({
    n: i + 1,
    title: stage.title,
    acceptance: stage.acceptance,
    status: stage.status,
    kind:
      stage.status === "passed"
        ? "passed"
        : i === at && isGoalRunning(goal.status)
          ? "current"
          : "upcoming",
    tasks: (stage.tasks ?? []).map((task) => ({
      bot: roster.get(task.botId),
      task: task.task,
      status: task.status,
    })),
    evidence: stage.evidence,
    reworks: stage.reworks ?? 0,
    feedback: stage.feedback,
  }));
  return {
    status: goal.status,
    idle: goal.idle === true,
    title: goal.title ?? "",
    number,
    count,
    segments,
    barLabel,
    faces,
    stages: stageViews,
    working,
    at: current ? at : -1,
  };
}
