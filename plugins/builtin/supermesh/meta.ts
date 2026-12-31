import type { PluginMeta } from "../../../client/inject/types";

export const supermeshMeta: PluginMeta = {
  id: "supermesh",
  packageName: "dsh-supermesh",
  installSpec: "dsh-supermesh",
  desktopOnly: true,
  defaultPinnedWorkspaces: ["代理工作区"],
  defaultWorkspaceSuffix: "/.supermesh/workspace",
  title: { zh: "超级代理", en: "Supermesh" },
  description: {
    zh: "多代理编排、工单执行、渠道与项目协作工作台",
    en: "Multi-agent orchestration, ticket execution, channels and project workspace",
  },
  icon: "puzzle",
};

export const metadata = {
  id: "supermesh",
  order: 6,
  packages: [supermeshMeta],
  desktopCommands: [supermeshMeta.id],
} as const;
