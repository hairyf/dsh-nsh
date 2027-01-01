import type { DshStore } from "../app-store";
import type { TranscriptItem } from "../domain-types";

// Count replies by turn, using the same text as the platform's message view.
export function copyReply(
  store: DshStore,
  raw: string,
  assistantText: (item: TranscriptItem) => string,
  copy: (text: string) => void,
) {
  const arg = raw.trim() || "1";
  const n = Number(arg);
  const warn = (en: string, zh: string) =>
    store.showNotice("/copy", store.settings().lang === "zh-CN" ? zh : en, "warning");
  if (!/^[0-9]+$/.test(arg) || !Number.isSafeInteger(n) || n < 1) {
    warn(
      "Usage: /copy [N] (N = Nth-latest reply, default 1; e.g. /copy 2)",
      "用法：/copy [N]（N = 倒数第 N 条回复，默认 1；如 /copy 2）",
    );
    return false;
  }
  const session = store.transcript();
  const replies: { text: string; streaming: boolean; narration: boolean }[] = [];
  let current: (typeof replies)[number] | undefined;
  for (const row of session.items) {
    if (row.role === "user") {
      if (current) replies.push(current);
      current = undefined;
    } else if (row.role === "assistant") {
      const text = assistantText(row);
      const narration = /^\s*⏵/.test(text);
      if (row.streaming || (text.trim() && (!narration || !current || current.narration)))
        current = { text, streaming: row.streaming, narration };
    }
  }
  if (session.running) replies.push({ text: "", streaming: true, narration: false });
  else if (current) replies.push(current);
  const target = replies[replies.length - n];
  if (!replies.length) warn("No assistant reply to copy", "没有可复制的助手回复");
  else if (!target)
    warn(
      `Only ${replies.length} ${replies.length === 1 ? "reply" : "replies"} available`,
      `只有 ${replies.length} 条可复制的回复`,
    );
  else if (target.streaming)
    warn("The reply is still streaming; copy after it finishes", "回复仍在生成，完成后再复制");
  else {
    copy(target.text);
    return true;
  }
  return false;
}
