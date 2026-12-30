export type ShortcutScope = "app" | "tui" | "global";

export interface ShortcutSpec {
  id: string;
  defaultKey: string;
  alternateKeys: readonly string[];
  labelEn: string;
  labelZh: string;
  scope: ShortcutScope;
}

function scoped(scope: ShortcutScope) {
  return (id: string, defaultKey: string, labelZh: string, labelEn: string, ...alternateKeys: string[]): ShortcutSpec =>
    ({ id, defaultKey, labelZh, labelEn, alternateKeys, scope });
}

const app = scoped("app");
const tui = scoped("tui");
const both = scoped("global");

// Keep app and terminal bindings separate: e.g. Ctrl+K is search in the app
// but belongs to the question card in the terminal.
export const SHORTCUT_SPECS: ShortcutSpec[] = [
  app("search", "ctrl+k", "统一搜索", "Unified search"),
  app("findInChat", "ctrl+f", "会话内搜索", "Find in chat"),
  app("newChat", "ctrl+n", "新对话", "New chat"),
  app("chats", "ctrl+1", "对话", "Chats"),
  app("devices", "ctrl+2", "设备", "Devices"),
  app("features", "ctrl+4", "功能中心", "Features"),
  app("sidebar", "ctrl+b", "切换侧栏", "Toggle sidebar"),
  app("switchMode", "ctrl+shift+m", "切换模式", "Switch mode"),
  app("settings", "ctrl+,", "打开设置", "Open settings"),
  app("help", "ctrl+/", "查看快捷键", "Show shortcuts"),
  app("back", "escape", "返回", "Go back", "alt+left", "browserback"),
  app("pasteAttachment", "ctrl+v", "粘贴附件", "Paste attachment"),
  both("send", "enter", "发送消息", "Send message"),
  both("newline", "shift+enter", "换行", "Insert newline"),
  tui("paste", "ctrl+v", "粘贴", "Paste", "alt+v"),
  tui("history", "ctrl+r", "搜索输入历史", "Search input history"),
  tui("editor", "ctrl+g", "打开外部编辑器", "Open external editor"),
  tui("transcript", "ctrl+o", "展开对话记录", "Expand transcript"),
  tui("trajectory", "ctrl+t", "查看执行轨迹", "View trajectory"),
  tui("dashboard", "ctrl+a", "会话总览", "Session dashboard"),
  tui("contextPanel", "ctrl+p", "查看上下文", "Show context"),
  tui("continue", "alt+r", "继续上次会话", "Resume last session"),
  tui("showAll", "ctrl+e", "显示全部内容", "Show all"),
  tui("redraw", "ctrl+l", "重绘终端", "Redraw terminal"),
  tui("todoFold", "ctrl+q", "折叠或展开任务", "Toggle tasks", "alt+q"),
  tui("questionFold", "ctrl+k", "折叠或展开问题", "Toggle question"),
  tui("questionDetailUp", "alt+up", "向上滚动问题详情", "Scroll question details up"),
  tui("questionDetailDown", "alt+down", "向下滚动问题详情", "Scroll question details down"),
  tui("expandEditor", "ctrl+shift+e", "展开输入框", "Expand editor"),
  tui("undo", "ctrl+z", "撤销输入", "Undo draft edit"),
  tui("sidePanel", "ctrl+b", "切换侧栏焦点", "Cycle side panel focus"),
  tui("sidePanelZoom", "alt+z", "缩放侧栏", "Zoom side panel"),
];

type ShortcutEvent = {
  key: string;
  modifiers: { control: boolean; shift: boolean; alt: boolean; platform: boolean; altGraph?: boolean };
  isComposing?: boolean;
  cancelled?: boolean;
};

function keyName(key: string): string {
  const value = key.toLowerCase().replace(/^arrow/, "");
  if (value === "esc") return "escape";
  if (value === "return") return "enter";
  return value === " " ? "space" : value;
}

/** Invalid custom chords fall back to defaults and cannot consume normal typing. */
function customChord(raw: string): string | undefined {
  const parts = raw.toLowerCase().split("+").map(s => s.trim());
  const key = keyName(parts.pop() ?? "");
  const mods = new Set(parts);
  if (!mods.has("ctrl") && !mods.has("alt")) return;
  if (mods.size !== parts.length || parts.some(p => !["ctrl", "alt", "shift"].includes(p))) return;
  if (key.length !== 1 && !/^(enter|tab|space|backspace|delete|up|down|left|right|home|end|pageup|pagedown)$/.test(key)) return;
  return [...["ctrl", "alt", "shift"].filter(p => mods.has(p)), key].join("+");
}

export function shortcutKeys(spec: ShortcutSpec, overrides: Readonly<Record<string, string>> = {}, mac = false): string[] {
  // Do not split a punctuation key such as Ctrl+, at the end of a chord.
  const custom = overrides[spec.id]?.split(/[,;](?=\s*(?:ctrl|alt|shift)\s*\+)/i)
    .map(customChord).filter((s): s is string => !!s);
  if (custom?.length) return custom;
  if (spec.id === "back" && mac) return ["escape", "cmd+[", "browserback"];
  return [spec.defaultKey, ...spec.alternateKeys];
}

/** Match an NSH key event. The caller owns focus/overlay precedence and execution. */
export function matchShortcut(event: ShortcutEvent, scope: "app" | "tui",
  overrides: Readonly<Record<string, string>> = {}, mac = false): ShortcutSpec | undefined {
  const m = event.modifiers;
  if (event.isComposing || event.cancelled || m.altGraph || (m.platform && (!mac || m.control))) return;
  const primary = m.platform ? "cmd" : m.control ? "ctrl" : "";
  const chord = [primary, m.alt && "alt", m.shift && "shift", keyName(event.key)].filter(Boolean).join("+");
  return SHORTCUT_SPECS.find(spec => {
    if (spec.scope !== scope && spec.scope !== "global") return false;
    return shortcutKeys(spec, overrides, mac).some(key => {
      if (!mac || spec.id === "undo") return key === chord;
      const cmd = key.replace(/^ctrl\+/, "cmd+");
      return cmd === chord || (scope === "tui" && key === chord);
    });
  });
}
