import type { ToolCallView } from "../../../shared/domain-types";
import type { ChatRow, Process } from "./chat-rows.ts";

type Mode = "compact" | "standard" | "detailed" | "verbose";
export type WorkPreferences = {
  transcriptView?: Mode | "normal" | "expanded" | null;
  collapseTiming?: "completion" | "next-input";
  foldedReplies?: "all" | "final";
};

// ui-chat/presentation-policy: grouping a step run and folding its owning
// turn are independent decisions. A resolved policy also keys the row cache.
const policies = (["compact", "standard", "detailed", "verbose"] as const).flatMap(mode =>
  (["completion", "next-input"] as const).flatMap(collapseTiming =>
    (["all", "final"] as const).map(foldedReplies => Object.freeze({
      mode, collapseTiming, foldedReplies,
      foldCompletedTurns: mode !== "verbose",
      stepGrouping: mode === "verbose" ? "none" : mode === "detailed" ? "history" : "collapsed",
      liveProcessDetail: mode === "standard" || mode === "detailed",
      settledReasoningPreview: mode !== "compact",
      programCallsOpen: mode === "verbose",
    } as const))));

export function workPolicy(prefs: WorkPreferences = {}) {
  const raw = prefs.transcriptView;
  const mode = raw === "normal" || raw === "expanded" || raw === "detailed" ? "detailed"
    : raw === "compact" || raw === "verbose" ? raw : "standard";
  const timing = prefs.collapseTiming === "next-input" ? "next-input" : "completion";
  const replies = prefs.foldedReplies === "final" ? "final" : "all";
  return policies.find(p => p.mode === mode && p.collapseTiming === timing && p.foldedReplies === replies)!;
}

// ui-chat/locale: completed and running labels respectively. The bridge
// starts tools at dispatch, so there is no argument-preparation phase here.
const labels = {
  read: ["已读取文件", "Read files", "正在读取文件", "Reading files"],
  readImage: ["已读取图片", "Read images", "正在读取图片", "Reading images"],
  write: ["已写入文件", "Wrote files", "正在写入文件", "Writing files"],
  search: ["已搜索代码", "Searched code", "正在搜索代码", "Searching code"],
  edit: ["修改了文件", "Edited files", "正在编辑文件", "Editing files"],
  commands: ["执行了命令", "Ran commands", "正在运行命令", "Running commands"],
  code: ["运行了代码", "Ran code", "正在运行代码", "Running code"],
  webSearch: ["已搜索网页", "Searched the web", "正在搜索网页", "Searching the web"],
  webFetch: ["已访问网页", "Visited web pages", "正在访问网页", "Visiting web pages"],
  subagents: ["已协调子智能体", "Coordinated subagents", "正在协调子智能体", "Coordinating subagents"],
  plan: ["更新了计划", "Updated the plan", "正在更新计划", "Updating the plan"],
  questions: ["向用户提出了问题", "Asked questions", "等待你的操作", "Waiting for your action"],
  tools: ["已调用工具", "Called tools", "正在调用工具", "Calling tools"],
  context: ["已注入上下文", "Injected context"],
  thinking: ["已完成分析", "Analysis completed", "正在分析请求", "Analyzing the request"],
};
type Activity = keyof typeof labels;

export function activity(name: string): Activity {
  if (name === "read" || name === "write") return name;
  if (name === "read_image") return "readImage";
  if (name === "grep" || name === "glob" || name.endsWith("_inspect")) return "search";
  if (name === "edit" || name === "apply_patch") return "edit";
  if (["bash", "pwsh", "exec_command", "write_stdin"].includes(name) || name.startsWith("terminal_")) return "commands";
  if (name === "run_code" || name === "cua_run_code") return "code";
  if (name === "web_search") return "webSearch";
  if (name === "web_fetch") return "webFetch";
  if (name === "subagent" || name.startsWith("subagent_")) return "subagents";
  if (["todo_write", "create_goal", "update_goal", "get_goal"].includes(name)) return "plan";
  if (name === "ask_user_question" || name === "request_user_input") return "questions";
  return "tools";
}

const detailKeys = ["title", "description", "objective", "task", "task_name", "name", "question", "questions", "prompt", "message",
  "command", "cmd", "queries", "query", "pattern", "url", "uri", "file_path", "path", "target", "action", "status"];
const segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;

function detail(value: unknown): string {
  const text = typeof value === "string" ? value
    : Array.isArray(value) && value.every(s => typeof s === "string") ? value.join(", ") : "";
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= 160) return normalized;
  // Some native runtimes do not expose Intl. Keep combining marks, modifiers,
  // flags and ZWJ sequences together there as well.
  const parts = segmenter?.segment(normalized) ?? normalized.matchAll(/\p{Regional_Indicator}{2}|.[\p{Mark}\p{Emoji_Modifier}]*(?:\u200D.[\p{Mark}\p{Emoji_Modifier}]*)*/gu);
  let count = 0;
  let prefix = "";
  for (const part of parts) {
    if (++count > 160) return `${prefix.trimEnd()}…`;
    if (count < 160) prefix += "segment" in part ? part.segment : part[0];
  }
  return normalized;
}

function toolDetail(tool: ToolCallView): string {
  const args = tool.metadata;
  if (args && typeof args === "object" && !Array.isArray(args)) for (const key of detailKeys) {
    const value = args[key];
    if (key === "questions" && Array.isArray(value)) {
      for (const q of value) {
        const text = q && typeof q === "object" && !Array.isArray(q) && detail(q.question);
        if (text) return text;
      }
    } else {
      const text = detail(value);
      if (text) return text;
    }
  }
  return detail(tool.name);
}

export function reasoningText(text: string): string {
  if ("<signature>".startsWith(text)) return "";
  if (!text.startsWith("<signature>")) return text;
  const end = text.indexOf("</signature>");
  return end < 0 ? "" : text.slice(end + "</signature>".length).replace(/^(?:\r?\n)+/, "");
}

function reasoningDetail(rows: ChatRow[]) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.kind !== "assistant" || !row.item.streaming) continue;
    const paragraphs = reasoningText(row.item.reasoning ?? "").split(/\r?\n[\t ]*\r?\n/);
    for (let j = paragraphs.length - 1; j >= 0; j--) {
      const text = detail(paragraphs[j].replaceAll("**", ""));
      if (text) return text;
    }
  }
  return "";
}

export type WorkSummary = { activity: Activity; categories: Activity[]; detail: string };

export function stepSummary(rows: ChatRow[], live: boolean, detailed: boolean): WorkSummary {
  const counts = new Map<Activity, number>();
  let running: ToolCallView | undefined;
  for (const row of rows) {
    if (row.kind !== "tool") continue;
    const { tool } = row.call;
    const kind = activity(tool.name);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    if (live && tool.status === "running" && (tool.callSeq ?? Infinity) >= (running?.callSeq ?? -Infinity)) running = tool;
  }
  if (rows.every(row => row.kind === "notice")) counts.set("context", rows.length);
  const categories = [...counts].sort((a, b) => b[1] - a[1]).map(([kind]) => kind);
  return {
    categories,
    activity: running ? activity(running.name) : live ? "thinking" : categories[0] ?? "thinking",
    detail: live && detailed ? running ? toolDetail(running) : reasoningDetail(rows) : "",
  };
}

function doneTitle(categories: Activity[], zh: boolean) {
  const names = categories.slice(0, 3).map(kind => labels[kind][zh ? 0 : 1]);
  if (!names.length) return labels.thinking[zh ? 0 : 1];
  for (let i = 1; i < names.length; i++) names[i] = names[i][0].toLowerCase() + names[i].slice(1);
  if (names.length === 2) {
    if (zh && names.every(s => s.startsWith("已"))) names[1] = names[1].slice(1);
    return names.join(zh ? "并" : " and ");
  }
  return names.join(zh ? "，" : ", ") + (categories.length > 3 ? zh ? "等" : ", etc." : "");
}

export function workDuration(ms: number, zh: boolean) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const parts = [];
  if (hours) parts.push(hours + (zh ? " 小时" : "h"));
  if (hours || minutes) parts.push(minutes + (zh ? " 分" : "m"));
  parts.push((seconds % 60) + (zh ? " 秒" : "s"));
  return parts.join(" ");
}

export function workTitle(row: Process, zh: boolean): string {
  if (row.scope === "turn") {
    const { endReason, durationMs } = row.trace;
    if (endReason === "aborted" || endReason === "interrupted") return zh ? "已停止" : "Stopped";
    if (endReason === "error") return zh ? "处理失败" : "Failed";
    if (durationMs == null) return zh ? "已完成" : "Completed";
    return (zh ? "已完成，用时 " : "Completed in ") + workDuration(Math.max(1000, durationMs), zh);
  }
  if (!row.live) return doneTitle(row.categories, zh);
  const thinkingNext = row.activity === "thinking" && row.categories.length && row.categories[0] !== "context";
  const title = thinkingNext ? doneTitle(row.categories, zh) + (zh ? "，正在思考下一步" : ", thinking about the next step")
    : labels[row.activity][zh ? 2 : 3];
  return row.detail ? `${title} · ${row.detail}` : title;
}
