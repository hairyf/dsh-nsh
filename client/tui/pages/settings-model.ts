import type { AppSettings, RuntimeStatus, StatusBarConfig } from "../../shared/contracts/models";
import { localized } from "../utils/locale.ts";
import { notificationOptions, notificationValue } from "../../shared/notification-settings";

export type Setting = {
  id: string;
  group: string;
  label: string;
  keywords: string;
  hint?: string;
} & (
  | { kind: "toggle"; value: boolean; patch: (step: number) => Partial<AppSettings> }
  | { kind: "choice"; value: string; patch: (step: number) => Partial<AppSettings> }
  | { kind: "action"; value: string; action: "help" | "doctor" | "retry" | "diagnostics" }
);

type ToggleKey = { [K in keyof AppSettings]-?: AppSettings[K] extends boolean ? K : never }[keyof AppSettings];
type BarKey = Exclude<keyof StatusBarConfig, "cacheScope">;

// Rebuild from the last acknowledged settings. A failed save never changes the
// checkmark, and a nested edit carries the other fields through unchanged.
export function settingRows(s: AppSettings, runtime: Pick<RuntimeStatus, "phase" | "connected" | "dshVersion" | "lastError">) {
  const t = (en: string, zh: string) => localized(s.lang, en, zh);
  let group = t("Appearance & layout", "外观与布局");
  const rows: Setting[] = [];
  const field = (id: string, en: string, zh: string, hint?: string) => ({
    id, group, label: t(en, zh), keywords: `${id} ${en} ${zh} ${group}`.toLowerCase(), hint,
  });
  function toggle(key: ToggleKey, en: string, zh: string, hint?: string) {
    rows.push({ ...field(key, en, zh, hint), kind: "toggle", value: s[key], patch: () => ({ [key]: !s[key] }) });
  }
  function choice<T extends string | number>(id: string, en: string, zh: string, current: T,
    options: readonly (readonly [T, string])[], patch: (value: T) => Partial<AppSettings>, hint?: string) {
    const i = options.findIndex(([key]) => key === current);
    rows.push({ ...field(id, en, zh, hint), kind: "choice", value: `‹ ${options[i]?.[1] ?? current} ›`,
      patch: step => patch(options[i < 0 ? 0 : (i + step + options.length) % options.length][0]) });
  }
  choice("lang", "Language", "语言", s.lang, [["en", "English"], ["zh-CN", "简体中文"]], lang => ({ lang }));
  choice("colorScheme", "GUI appearance", "图形界面配色", s.colorScheme, [
    ["system", t("System", "跟随系统")], ["light", t("Light", "浅色")], ["dark", t("Dark", "深色")],
  ], colorScheme => ({ colorScheme }));
  toggle("launchpad", "Show launchpad on startup", "启动时显示启动台");
  toggle("minimal", "Minimal interface", "极简界面", t("Skips the launchpad and uses a compact status line", "跳过启动台并使用精简状态栏"));
  choice("scrollGutter", "Scroll gutter", "滚动条样式", s.scrollGutter, [
    ["timeline", t("Timeline", "时间线")], ["scrollbar", t("Scrollbar", "滚动条")], ["off", t("Hidden", "隐藏")],
  ], scrollGutter => ({ scrollGutter }));
  choice("diffLayout", "Diff layout", "差异布局", s.diffLayout, [
    ["auto", t("Auto", "自动")], ["split", t("Side by side", "并排")], ["unified", t("Unified", "统一")],
  ], diffLayout => ({ diffLayout }));

  group = t("Conversation & input", "对话与输入");
  toggle("vimMode", "Vim editing", "Vim 编辑模式");
  toggle("smoothStreaming", "Smooth streaming", "平滑流式输出");
  toggle("thinkingFold", "Fold reasoning", "折叠思考过程");
  toggle("cotTranslation", "Prefer translated reasoning", "优先显示思考译文");
  toggle("turnUsageRow", "Show usage after each turn", "每轮显示用量");
  toggle("foldTerminalCommand", "Fold terminal commands", "折叠终端命令");
  toggle("jobGroupFold", "Fold job groups", "折叠后台任务组");
  choice("mathRendering", "Math rendering", "公式渲染", s.mathRendering, [
    ["auto", t("Auto", "自动")], ["source", t("Source", "源码")],
  ], mathRendering => ({ mathRendering }));
  rows.push({ ...field("shortcuts", "Keyboard shortcuts", "快捷键"), value: t("View ›", "查看 ›"), kind: "action", action: "help" });

  group = t("Side panel", "侧栏");
  const side = s.sidePanel;
  const widthHint = t("Requires at least 93 columns", "可用宽度至少需要 93 列");
  for (const [key, en, zh] of [["splitEnabled", "Enable split view", "启用分栏"], ["open", "Show side panel", "显示侧栏"]] as const) {
    rows.push({ ...field(`sidePanel.${key}`, en, zh, widthHint), kind: "toggle", value: side[key],
      patch: () => ({ sidePanel: { ...side, [key]: !side[key] } }) });
  }
  const ratio = Math.round(side.ratio * 100);
  const widths = [...new Set([20, 25, 30, 32, 35, 40, 45, 50, ratio])].sort((a, b) => a - b);
  choice("sidePanel.ratio", "Preferred side width", "侧栏宽度", ratio, widths.map(n => [n, `${n}%`] as const),
    n => ({ sidePanel: { ...side, ratio: n / 100 } }), widthHint);

  group = t("Status line", "状态栏");
  const hint = s.minimal ? t("Exit minimal mode to use these preferences", "退出极简模式后生效") : undefined;
  const bar = s.statusBar;
  const switches: [BarKey, string, string][] = [
    ["compact", "Compact layout", "紧凑布局"], ["model", "Model", "模型"], ["thinking", "Reasoning effort", "思考强度"],
    ["mode", "Permission mode", "权限模式"], ["contextUsage", "Context usage", "上下文用量"], ["contextBar", "Context bar", "上下文占用条"],
    ["cache", "Cache hit rate", "缓存命中率"], ["tokens", "Token counts", "Token 用量"], ["tps", "Generation speed", "生成速度"],
    ["cost", "Cost", "费用"], ["goal", "Goal", "目标"], ["jobs", "Background jobs", "后台任务"], ["gitBranch", "Git branch", "Git 分支"],
    ["cwd", "Working directory", "工作目录"], ["sessionTitle", "Session title", "会话标题"], ["sessionId", "Session ID", "会话 ID"],
    ["activity", "Activity", "活动状态"], ["trajectory", "Trajectory", "执行轨迹"], ["shortcutHint", "Shortcut hint", "快捷键提示"],
  ];
  for (const [key, en, zh] of switches) {
    rows.push({ ...field(`statusBar.${key}`, en, zh, hint), kind: "toggle", value: bar[key],
      patch: () => ({ statusBar: { ...bar, [key]: !bar[key] } }) });
    if (key === "cache") choice("statusBar.cacheScope", "Cache scope", "缓存统计范围", bar.cacheScope, [
      ["both", t("Both", "两者")], ["request", t("Request", "本次请求")], ["session", t("Session", "当前会话")],
    ], cacheScope => ({ statusBar: { ...bar, cacheScope } }), hint);
  }

  group = t("Notifications", "通知");
  toggle("notificationsEnabled", "Notifications (preference only)", "通知（仅保存偏好）");
  if (s.notificationsEnabled)
    for (const option of notificationOptions) {
      const value = notificationValue(s, option);
      rows.push({
        ...field(option.id, option.title[1], option.title[0]),
        kind: "toggle",
        value,
        patch: () => ({ notificationPreferences: { [option.id]: !value } }),
      });
    }
  group = t("Runtime", "运行环境");
  rows.push({
    ...field(
      "diagnostics",
      "Logs & diagnostics",
      "日志与诊断",
      t("Log level, sensitive context, ZIP and recovery", "日志级别、敏感上下文、ZIP 与异常恢复"),
    ),
    kind: "action",
    action: "diagnostics",
    value: "›",
  });
  rows.push({
    ...field("doctor", "DSH diagnostics", "DSH 诊断", runtime.lastError ?? undefined),
    kind: "action",
    action: "doctor",
    value: [runtime.phase, runtime.dshVersion, "›"].filter(Boolean).join(" "),
  });
  if (!runtime.connected)
    rows.push({
      ...field("retry", "Reconnect to DSH", "重新连接 DSH"),
      kind: "action",
      action: "retry",
      value: t("Retry ›", "重试 ›"),
    });
  return rows;
}

export function filterSettings(rows: Setting[], query: string) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return rows.filter(row => words.every(word => row.keywords.includes(word)));
}

// Group headings take one terminal line but are never keyboard stops.
export function settingLines(rows: Setting[]) {
  const lines: { key: string; title: string; index: number }[] = [];
  rows.forEach((row, index) => {
    if (row.group !== rows[index - 1]?.group) lines.push({ key: `group:${row.group}`, title: row.group, index: -1 });
    lines.push({ key: row.id, title: row.label, index });
  });
  return lines;
}

export function windowStart(start: number, focus: number, size: number, count: number) {
  if (focus < 0 || (focus === 1 && size >= 2)) return 0;
  return Math.max(0, Math.min(count - size, focus, Math.max(start, focus - size + 1)));
}
