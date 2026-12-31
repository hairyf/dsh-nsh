import type { PluginMeta } from "../../../client/inject/types";

export const cuaAnimationsMeta: PluginMeta = {
  id: "cua-animations",
  packageName: "@deepseek-ai/dsh-cua",
  hostRowId: "ui-cua",
  componentRows: ["cua-animations"],
  enabledSetting: { ns: "ui-cua", key: "enabled" },
  embeddedIn: "@deepseek-ai/dsh-web-app",
  title: { zh: "电脑操作", en: "Computer use" },
  description: {
    zh: "允许智能体操作电脑，并用边框和虚拟指针显示操作位置。",
    en: "Let the agent control your computer and show its actions with a border and virtual pointer.",
  },
  icon: "browser-pointer",
  cardIconSize: 17,
};

export const metadata = {
  id: "cua-animations",
  official: true,
  order: 1,
  packages: [cuaAnimationsMeta],
} as const;
