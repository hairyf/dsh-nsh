import type { PluginMeta } from "../../../client/inject/types";

export const team: PluginMeta = {
  id: "team",
  packageName: "@deepseek-ai/dsh-agent-team",
  hostProvided: true,
  title: { zh: "智能体团队协作", en: "Agent teamwork" },
  description: {
    zh: "通过共享任务板协调多个智能体的分工与进度。",
    en: "Coordinate work and progress across agents on a shared task board.",
  },
  icon: "people",
};

export const metadata = { id: "team", official: true, order: 3, packages: [team] } as const;
