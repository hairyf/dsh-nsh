import type { PluginMeta } from "@dsh-nsh/extensions";

export const timelineMeta: PluginMeta = {
  id: "task-timeline",
  packageName: "@deepseek-ai/dsh-timeline",
  hostProvided: true,
  title: { zh: "时间线", en: "Timeline" },
  description: {
    zh: "在长程任务中跟踪任务树、进度和阶段报告。",
    en: "Track the task tree, progress and reports for long-running work.",
  },
  auxiliaryModels: {
    "auxiliary-model-timeline-report": {
      zh: "根据会话活动生成时间线报告。",
      en: "Summarizes session activity in timeline reports.",
    },
  },
  icon: "tree",
};

export const metadata = {
  id: "timeline",
  official: true,
  order: 9,
  packages: [timelineMeta],
} as const;
