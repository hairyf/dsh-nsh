export type Language = "zh-CN" | "en";

export function isChinese(lang: string): boolean {
  return /^zh(?:[-_]|$)/i.test(lang);
}

// Keeping both strings on one row prevents partial language updates.
const labels = {
  "nav.chats": ["新建会话", "New chat"],
  "nav.devices": ["设备", "Devices"],
  "nav.schedules": ["定时任务", "Schedules"],
  "nav.agents": ["Agent", "Agent"],
  "nav.features": ["功能中心", "Features"],
  "nav.settings": ["设置", "Settings"],
  "nav.sessions": ["会话", "Sessions"],
  "nav.workspaces": ["工作区", "Workspaces"],
  "nav.plugins": ["插件", "Plugins"],
  "nav.skills": ["技能", "Skills"],
  "nav.models": ["模型", "Models"],
  "nav.terminal": ["终端", "Terminal"],
  "action.newChat": ["新对话", "New chat"],
  "action.search": ["搜索", "Search"],
  "action.connect": ["连接", "Connect"],
  "action.disconnect": ["断开连接", "Disconnect"],
  "action.send": ["发送", "Send"],
  "action.stop": ["停止", "Stop"],
  "action.cancel": ["取消", "Cancel"],
  "action.save": ["保存", "Save"],
  "action.close": ["关闭", "Close"],
  "action.retry": ["重试", "Retry"],
  "action.back": ["返回", "Back"],
  "action.copy": ["复制", "Copy"],
  "action.rename": ["重命名", "Rename"],
  "action.delete": ["删除", "Delete"],
  "filter.all": ["全部", "All"],
  "filter.running": ["运行中", "Running"],
  "filter.pending": ["待处理", "Pending"],
  "filter.unread": ["未读", "Unread"],
  "theme.light": ["浅色", "Light"],
  "theme.dark": ["深色", "Dark"],
  "commands.title": ["命令", "Commands"],
  "commands.empty": ["没有匹配的命令", "No matching commands"],
  "commands.session": ["会话", "Session"],
  "commands.model": ["模型与账户", "Models and accounts"],
  "commands.workspace": ["工作区", "Workspace"],
  "commands.tools": ["工具与插件", "Tools and plugins"],
  "commands.interface": ["界面", "Interface"],
  "commands.system": ["应用", "Application"],
  "commands.plugin": ["插件", "Plugins"],
  "commands.host": ["主机命令", "Host commands"],
  "commands.skill": ["技能", "Skills"],
  "shortcuts.title": ["快捷键", "Keyboard shortcuts"],
  "runtime.detecting": ["检测中", "Detecting"],
  "runtime.downloading": ["下载中", "Downloading"],
  "runtime.starting": ["启动中", "Starting"],
  "runtime.ready": ["就绪", "Ready"],
  "runtime.stopped": ["已停止", "Stopped"],
  "runtime.error": ["启动失败", "Startup failed"],
  "runtime.safeMode": ["安全模式", "Safe mode"],
} satisfies Record<string, [string, string]>;

export type TranslationKey = keyof typeof labels;

export function tr(lang: string, key: string, fallback = key): string {
  if (!Object.hasOwn(labels, key)) return fallback;
  return labels[key as TranslationKey][isChinese(lang) ? 0 : 1];
}
