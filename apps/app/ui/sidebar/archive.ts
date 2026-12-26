import type { ArchiveActivity, RpcParams, RpcResult, SessionSummary } from "../../../../shared/domain-types";
import type { Prompt } from "./sidebar-dialog";
import type { Translate } from "./workspace-tree";

function activityLine({ kind, items = [] }: ArchiveActivity, t: Translate) {
  if (kind === "turn") return t("当前回复", "Current response");
  const family = kind === "subagent" ? t("子代理", "Subagents")
    : kind === "job" ? t("后台任务", "Background jobs")
    : kind === "schedule" ? t("定时任务", "Scheduled tasks") : kind;
  if (!items.length) return family;
  const names = items.map(item => item.label || item.id).join(t("、", ", "));
  return `${family} (${items.length})${t("：", ": ")}${names}`;
}

// The host, not the sidebar's turn status, knows about detached work.
export async function requestArchive(
  session: Pick<SessionSummary, "id" | "title" | "archived">,
  t: Translate,
  call: (params: RpcParams<"sessions/archive">) => Promise<RpcResult<"sessions/archive"> | null>,
  apply: (sessionId: string, value: boolean) => void,
): Promise<Prompt | null> {
  const sessionId = session.id;
  const value = !session.archived;
  const reply = await call({ sessionId, value });
  if (reply?.sessionId !== sessionId) return null;
  if (reply.flag === "archive") {
    if (reply.value === value) apply(sessionId, value);
    return null;
  }
  if (!value || reply.flag !== "session-active" || !reply.owner || !reply.activity?.length) return null;
  return {
    title: t("停止工作并归档？", "Stop work and archive?"),
    action: t("停止并归档", "Stop and archive"),
    description: t(
      `归档“${session.title}”将停止此会话的所有活动。会话记录会保留，但取消归档不会自动重启已停止的工作。`,
      `Archiving “${session.title}” stops all work in this conversation. History is kept, but unarchiving won’t restart stopped work.`,
    ),
    details: reply.activity.map(entry => `• ${activityLine(entry, t)}`).join("\n"),
    onConfirm: async () => {
      const result = await call({ sessionId, value: true, owner: reply.owner, stopActivity: true });
      if (result?.sessionId !== sessionId || result.flag !== "archive" || result.value !== true) return false;
      apply(sessionId, true);
      return true;
    },
  };
}
