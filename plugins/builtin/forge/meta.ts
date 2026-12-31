import type { PluginMeta } from "../../../client/inject/types";

export const forgeMeta: PluginMeta = {
  id: "forge",
  packageName: "@deepseek-ai/dsh-experimental-forge-bundle",
  title: { zh: "变更请求与工作树", en: "Change requests & worktrees" },
  description: {
    zh: "评审 GitHub 拉取请求和 GitLab 合并请求，使用独立的 Git 工作树隔离会话。",
    en: "Review GitHub pull requests and GitLab merge requests and isolate sessions in Git worktrees.",
  },
  icon: "merge",
  cardIconSize: 21,
};

export const metadata = {
  id: "forge",
  official: true,
  order: 3,
  packages: [forgeMeta],
} as const;
