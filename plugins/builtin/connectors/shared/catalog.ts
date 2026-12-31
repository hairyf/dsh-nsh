import type { Bundle } from "../../../../client/shared/contracts/management";

// Display order and translations from dsh-client-ui-connectors 0.4.0-rc.1.
export const connectors = [
  {
    id: "feishu",
    name: "@deepseek-ai/dsh-feishu",
    title: ["飞书", "Feishu"],
    description: [
      "在对话中使用飞书文档、消息及其他已授权的功能。",
      "Use Feishu documents, messages, and other authorized features in conversations.",
    ],
  },
  {
    id: "wecom",
    name: "@deepseek-ai/dsh-wecom",
    title: ["企业微信", "WeCom"],
    description: [
      "在对话中使用企业微信的文档、日程、会议、待办和消息。",
      "Use WeCom docs, calendar, meetings, to-dos, and messages in conversations.",
    ],
  },
  {
    id: "dingtalk",
    name: "@deepseek-ai/dsh-dingtalk",
    title: ["钉钉", "DingTalk"],
    description: [
      "在对话中使用钉钉的日程、待办、文档、AI 表格、群聊和通讯录。",
      "Use DingTalk calendar, to-dos, docs, AI tables, group chats, and contacts in conversations.",
    ],
  },
  {
    id: "tencent-meeting",
    name: "@deepseek-ai/dsh-tencent-meeting",
    title: ["腾讯会议", "Tencent Meeting"],
    description: [
      "在对话中使用腾讯会议的会议、录制、纪要和会议报告。",
      "Use Tencent Meeting meetings, recordings, minutes, and meeting reports in conversations.",
    ],
  },
  {
    id: "notion",
    name: "@deepseek-ai/dsh-notion",
    title: ["Notion", "Notion"],
    description: [
      "在对话中使用 Notion 页面、数据库及其他已授权的内容。",
      "Use Notion pages, databases, and other authorized content in conversations.",
    ],
  },
  {
    id: "tencent-docs",
    name: "@deepseek-ai/dsh-tencent-docs",
    title: ["腾讯文档", "Tencent Docs"],
    description: [
      "在对话中使用你有权限的腾讯文档内容。",
      "Use the Tencent Docs content you can access in conversations.",
    ],
  },
  {
    id: "linear",
    name: "@deepseek-ai/dsh-linear",
    title: ["Linear", "Linear"],
    description: [
      "在对话中使用 Linear 的议题、项目与评论。",
      "Use Linear issues, projects, and comments in conversations.",
    ],
  },
] as const;

export type Connector = (typeof connectors)[number];

export function installTarget(item: Connector, version: string | null): Bundle | undefined {
  if (!version || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version)) return;
  return {
    name: item.name,
    installTarget: { spec: item.name + "@" + version, version },
    installed: false,
    enabled: false,
    official: true,
    optional: true,
    removable: true,
    availability: "available",
    rows: [],
  };
}
