// Copied and adapted from DS-Bot e818174f1 src/client/goal-model.js and header.js.
// Copyright 2026 Fei2411 and the DS Bot contributors. Apache-2.0.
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
