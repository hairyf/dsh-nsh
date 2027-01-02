type Kind = "preset" | "permission" | "effort";
type Copy = readonly [en: string, zh: string, enDetail?: string, zhDetail?: string];
const names: Record<Kind, Record<string, Copy>> = {
  preset: {
    standard: ["Standard", "标准模式", "Coding, tools and workflows", "编程、工具调用与工作流"],
    chat: ["Chat", "聊天模式", "Conversation and web search", "对话与联网搜索"],
    ptc: ["PTC", "PTC 模式", "Programmatic tool calling", "通过程序组合多次工具调用"],
    code: ["PTC", "PTC 模式", "Programmatic tool calling", "通过程序组合多次工具调用"],
    minimal: ["Minimal", "极简模式", "A minimal set of tools", "精简工具集"],
    cordis: ["Cordis", "创造模式", "Create plugins and agent presets", "创建插件与智能体预设"],
  },
  permission: {
    default: ["Default", "默认"],
    "read-only": ["Read Only", "只读", "Inspect files without making changes", "仅查看文件，不进行更改"],
    "workspace-write": ["Workspace Write", "工作区读写", "Edit files within the workspace", "可编辑工作区内的文件"],
    auto: ["Auto Review", "自动审核", "Automatically review low-risk actions", "自动审核低风险操作"],
    "danger-full-access": ["Full Access", "完全访问", "Unrestricted shell and file operations", "不限制本地命令和文件操作"],
  },
  effort: {
    off: ["Off", "关闭"],
    none: ["None", "关闭"],
    minimal: ["Minimal", "最低"],
    low: ["Low", "低"],
    medium: ["Medium", "中"],
    high: ["High", "高"],
    xhigh: ["Extra High", "很高"],
    max: ["Max", "最高"],
    auto: ["Auto", "自动"],
  },
};

// Internal roles still resolve for running sessions. Custom labels can match any role.
const internalPresets = new Set(["reception", "orchestrator", "manager", "browser"]);
export function selectablePreset(item: { id: string }) {
  return !internalPresets.has(item.id);
}

// Keep catalog IDs and custom display names intact. Labels never go on the wire.
export function choiceLabel(kind: Kind, id: string, lang: string, fallback?: string) {
  const label = names[kind][id]?.[lang.startsWith("zh") ? 1 : 0];
  if (label) return label;
  if (fallback && fallback !== id) return fallback;
  return id.charAt(0).toUpperCase() + id.slice(1);
}

export function choiceText(kind: Kind, item: { id: string; label: string; description?: string }, lang: string) {
  const copy = names[kind][item.id];
  return {
    label: choiceLabel(kind, item.id, lang, item.label),
    detail: copy?.[lang.startsWith("zh") ? 3 : 2] || item.description,
    keywords: [item.id, item.label, item.description ?? "", copy?.[0] ?? "", copy?.[1] ?? ""].filter(Boolean),
  };
}
