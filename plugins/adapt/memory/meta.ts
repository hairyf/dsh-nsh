import type { PluginMeta } from "../../../client/inject/types";

export const memoryMeta: PluginMeta = {
  id: "memory",
  packageName: "nsh-memory",
  hostProvided: true,
  title: { zh: "记忆", en: "Memory" },
  description: { zh: "管理记忆与学习规则", en: "Manage memories and learned rules" },
  icon: "bulb",
};
