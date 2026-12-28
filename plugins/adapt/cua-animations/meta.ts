import type { PluginMeta } from "../types";

export const cuaAnimationsMeta: PluginMeta = {
  id: "cua-animations",
  packageName: "@deepseek-ai/dsh-cua-animations",
  hostRowId: "cua-animations",
  embeddedIn: "@deepseek-ai/dsh-web-app",
  title: { zh: "自动电脑操作动画", en: "Computer use animations" },
  description: {
    zh: "在智能体操作的窗口上显示高亮边框与虚拟指针。",
    en: "Show a border and virtual pointer on the windows that computer use operates.",
  },
  icon: "browser-pointer",
};
