import type { PluginMeta } from "../../../client/inject/types";

export const connectorsMeta: PluginMeta = {
  id: "official-connectors",
  packageName: "@deepseek-ai/dsh-client-ui-connectors",
  hostProvided: true,
  title: { zh: "连接器", en: "Connectors" },
  description: {
    zh: "安装官方连接器，管理账号和自定义 MCP 服务器。",
    en: "Install official connectors and manage accounts and custom MCP servers.",
  },
  icon: "link",
};

export const metadata = {
  id: "connectors",
  official: true,
  order: 8,
  packages: [connectorsMeta],
} as const;
