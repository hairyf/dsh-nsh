import type { PluginMeta } from "../../../client/inject/types";

import { PLUGIN_ID } from './shared/constants';

export const thirdKernelMeta: PluginMeta = {
  id: "third-kernel",
  packageName: PLUGIN_ID,
  installSpec: PLUGIN_ID,
  title: { zh: "第三方内核", en: "CLI kernels" },
  description: {
    zh: "在当前会话中切换 Codex、Claude Code 或 Antigravity。",
    en: "Switch this session to Codex, Claude Code or Antigravity.",
  },
  icon: "terminal",
};

export const metadata = {
  id: "kernel",
  order: 7,
  packages: [thirdKernelMeta],
} as const;
