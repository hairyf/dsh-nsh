// Names are the wire spelling. A usage string is only a hint, never part of the completion.
export type CommandSource = "local" | "host" | "plugin" | "skill";

export interface SlashCommand {
  name: string;
  label: string;
  group: string;
  source: CommandSource;
  description: string;
  descriptionEn: string;
  descriptionZh: string;
  aliases?: readonly string[];
  usage?: string;
}

export type CommandContribution = Pick<SlashCommand, "name" | "description"> &
  Partial<Omit<SlashCommand, "name" | "description" | "source">> & {
    source?: Exclude<CommandSource, "local">;
  };

function group(group: string) {
  return (name: string, label: string, descriptionZh: string, descriptionEn: string,
    usage?: string, aliases?: readonly string[]): SlashCommand => ({
    name, label, descriptionZh, descriptionEn, description: descriptionZh,
    source: "local", group, usage, aliases,
  });
}

const chat = group("session");
const model = group("model");
const space = group("workspace");
const tools = group("tools");
const ui = group("interface");
const app = group("system");

// Shared start-of-list order follows the desktop composer. Additional terminal
// commands are grouped by task; aliases resolve to one row, not duplicate picks.
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  chat("new", "新对话", "在当前工作区开始新对话", "Start a new chat in this workspace"),
  model("model", "模型", "查看或切换当前模型", "View or switch the active model", "[model]"),
  chat("compact", "压缩", "总结较早的对话，腾出上下文空间", "Summarize earlier turns to free context space"),
  tools("permission", "权限", "查看或切换权限预设", "Inspect or change the permission preset", "[preset]", ["permissions", "mode", "approvals"]),
  chat("plan", "计划", "切换计划模式", "Toggle plan mode", "[on|off]"),
  model("kernel", "内核", "选择新对话的后端", "Choose a backend for a new chat", "[id]"),
  model("acp", "ACP", "选择 ACP 单轮后端", "Choose a single-turn ACP backend", "[id]"),
  chat("goal", "目标", "查看或设置会话目标", "View or set the session goal", "[goal|pause|resume|clear]"),
  chat("feedback", "反馈", "提交当前会话的反馈", "Give feedback on this session", "<message>"),
  chat("export", "导出", "导出当前对话", "Export the current chat"),
  tools("terminal", "终端", "打开工作区终端", "Open a workspace terminal"),
  ui("features", "功能中心", "浏览所有功能", "Browse all features"),

  chat("clear", "清空", "清空当前对话", "Clear the current conversation"),
  chat("resume", "恢复会话", "继续已保存的会话", "Resume a saved session", "[session]"),
  chat("continue", "继续", "继续上次会话", "Continue the last session"),
  chat("share", "分享", "本地预览会话或配置", "Preview replay or configuration locally", "[config|import|hosted]"),
  chat("hosted-share", "托管分享", "审阅、发布、下载或撤销分享", "Review, publish, download or revoke a share"),
  space("config-import", "导入配置", "预览并选择要导入的项目", "Preview and select configuration changes"),
  chat("rename", "重命名", "更改当前会话的标题", "Rename this session", "<title>"),
  chat("recap", "回顾", "概括会话的近期进展", "Recap recent session activity"),
  chat("rewind", "回退", "将会话回退到较早的消息", "Return to an earlier message"),
  chat("tree", "会话树", "浏览会话分支与来源", "Browse the session family tree"),
  chat("fork", "分支", "从当前对话建立分支", "Fork the current conversation"),
  chat("copy", "复制", "复制最近或倒数第 N 条助手回复", "Copy the latest or Nth most recent reply", "[N]"),
  chat("btw", "旁问", "另问一个问题，不打断当前任务", "Ask a side question without interrupting the task", "<question>", ["side"]),
  chat("trace", "事件", "查看会话事件时间线", "Inspect the session event timeline"),
  chat("agentview", "会话总览", "查看全部会话的活动", "View activity across sessions"),
  chat("bg", "后台", "切到后台并打开会话管理器", "Background this session and open the session manager", undefined, ["background"]),
  chat("context", "上下文", "查看已加载的上下文", "Inspect the loaded context"),
  chat("status", "状态", "查看当前会话状态", "Show session status"),
  chat("cost", "用量", "查看会话的令牌用量", "Inspect session token usage", undefined, ["tokens"]),
  chat("agents", "子代理", "查看当前会话的子代理", "List subagents in this session"),
  chat("team", "团队", "查看或切换团队协作", "Inspect or toggle agent teams", "[status|on|off]"),
  chat("jobs", "任务", "查看当前会话的后台任务", "List background jobs in this session"),

  model("preset", "预设", "切换代理预设", "Switch the agent preset", "[preset]"),
  model("effort", "推理强度", "调整推理强度", "Adjust reasoning effort", "[level]"),
  model("thinking", "思考", "显示或隐藏思考内容", "Toggle reasoning display"),
  model("balance", "余额", "查看 DeepSeek 账户余额", "Show the DeepSeek account balance"),
  model("provider", "服务商", "管理模型服务商和接口", "Manage model providers and endpoints"),
  model("login", "登录", "查看账户凭据状态", "Check account credentials"),
  model("logout", "退出登录", "清除账户凭据", "Clear account credentials"),

  space("home", "工作区主页", "浏览工作区与会话", "Browse workspaces and sessions"),
  space("workspace", "工作区", "打开或管理工作区", "Open or manage a workspace", "[path]"),
  space("connect", "连接", "连接远程设备", "Connect to a remote device", "[host]"),
  space("init", "初始化", "在工作区创建 AGENTS.md", "Create AGENTS.md in the workspace"),
  space("add-dir", "目录", "查看工作目录和文件访问策略", "Inspect working directory and filesystem policy"),
  space("migrate", "迁移", "从其他工具导入会话", "Import sessions from another tool", "[source]"),

  tools("hooks", "钩子", "查看钩子状态", "Inspect hooks"),
  tools("schedule", "定时任务", "管理定时任务", "Manage scheduled tasks", undefined, ["schedules"]),
  tools("mcp", "MCP", "查看 MCP 服务器状态", "Inspect MCP servers"),
  tools("skills", "技能", "列出可用技能", "List available skills"),
  tools("plugin", "插件", "管理插件，查看信息和诊断报告", "Manage plugins and inspect diagnostics", "[list|info <name>|install <spec>|diagnostics]", ["plugins"]),
  ui("panel", "侧栏", "切换、聚焦或放大侧栏", "Toggle, focus or zoom the side panel", "[toggle|focus|zoom]"),
  ui("theme", "主题", "切换黑白主题", "Switch between light and dark themes", "[light|dark]"),
  ui("lang", "语言", "切换简体中文或英文", "Switch between Chinese and English", "[zh|zh-CN|en|status]"),
  ui("vim", "编辑模式", "切换 Vim 键位", "Toggle Vim bindings"),
  ui("terminal-setup", "终端设置", "查看终端配置说明", "View terminal setup instructions"),
  app("settings", "设置", "管理应用与插件设置", "Manage app and plugin settings"),
  app("config", "配置", "查看配置来源", "Show configuration sources"),
  app("reload", "重新加载", "重新读取并应用偏好设置", "Reload preferences from disk"),
  app("setup", "引导", "重新打开初始设置向导", "Reopen the setup guide"),
  app("doctor", "诊断", "检查本地运行环境", "Check the local runtime environment"),
  app("help", "帮助", "查看快捷键和命令", "Show shortcuts and commands"),
  app("tips", "提示", "查看操作提示", "Show usage tips"),
  app("restart", "重启", "重新启动 DSH 运行时", "Restart the DSH runtime"),
  app("exit", "退出", "退出应用", "Exit the application", undefined, ["quit", "q"]),
];
