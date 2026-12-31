import type { PluginMeta } from "../../../client/inject/types";

export const sidechatMeta: PluginMeta = {
  id: "sidechat",
  packageName: "@deepseek-ai/dsh-client-ui-sidechat",
  title: { zh: "旁问", en: "Side Question" },
  description: {
    zh: "在不打断主对话的情况下开启独立旁问线程",
    en: "Ask side questions in an isolated thread without interrupting the main conversation",
  },
  icon: "chat-plus",
};

export const sidechatCommand = {
  name: "btw",
  aliases: ["side"],
  usage: "<question>",
  meta: sidechatMeta,
};

export const metadata = {
  id: "sidechat",
  official: true,
  order: 2,
  packages: [sidechatMeta],
} as const;
