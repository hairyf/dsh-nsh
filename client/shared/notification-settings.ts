import type { AppSettings } from "./contracts/models";

export interface NotificationOption {
  id: string;
  title: [string, string];
  detail: [string, string];
  defaultValue?: boolean;
}

export const notificationOptions: NotificationOption[] = [
  {
    id: "completion",
    title: ["对话完成时通知", "Conversation completion"],
    detail: ["助理完成一轮回复时弹出系统通知", "When the assistant finishes a turn"],
  },
  {
    id: "approval",
    title: ["权限审批请求通知", "Permission requests"],
    detail: ["工具调用需要人工确认时发送提醒", "When a tool needs approval"],
  },
  {
    id: "question",
    title: ["提问通知", "Questions"],
    detail: ["助理等待你回答时发送提醒", "When the assistant needs an answer"],
  },
  {
    id: "preview",
    title: ["显示消息预览", "Message previews"],
    detail: ["在通知中显示回复和请求摘要", "Include reply and request details"],
    defaultValue: false,
  },
  {
    id: "live",
    title: ["实时活动", "Live Activities"],
    detail: [
      "在锁屏和灵动岛显示进度与待办",
      "Show progress and requests on the lock screen and Dynamic Island",
    ],
  },
];

export function notificationEnabled(settings: AppSettings, id: string, fallback = true) {
  return settings.notificationsEnabled && (settings.notificationPreferences?.[id] ?? fallback);
}

export function notificationValue(settings: AppSettings, option: NotificationOption) {
  return settings.notificationPreferences?.[option.id] ?? option.defaultValue ?? true;
}
