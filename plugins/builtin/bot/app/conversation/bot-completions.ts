// DS-Bot client/bot-completions.js. NSH provides current-part projections over dsh/rpc.
import { currentPart, type Team } from "../../shared/api";
import type { DshStore } from "../../../../../client/shared/app-store";
type Turn = { turn: number; response?: string };
export function watchBotCompletions(store: DshStore) {
  const seen = new Map<string, number>();
  const rows = new Map<string, { outline?: Turn[]; running: boolean }>();
  async function project(sessionId: string, running: boolean) {
    const projection = await store.requestAsync<{ values: { turnOutline?: Turn[] } } | null>(
      "dsh/rpc",
      { method: "session/projections", args: { request: { sessionId } } },
    );
    const outline = projection?.values?.turnOutline;
    if (Array.isArray(outline)) {
      const maxTurn = outline.at(-1)?.turn ?? -1;
      if ((seen.get(sessionId) ?? -1) > maxTurn) seen.set(sessionId, maxTurn);
      rows.set(sessionId, { outline, running });
    }
  }
  function sync(
    team: Team,
    visible: string,
    previous: Record<string, boolean>,
    notices: Set<string>,
  ) {
    const next: Record<string, boolean> = {};
    const parts = new Set<string>();
    for (const bot of team.bots) {
      const id = currentPart(bot);
      parts.add(id);
      const active = visible === "bot:" + bot.id;
      const row = rows.get(id);
      const status = { completionUnread: notices.has(id), running: !!team.work?.bots?.[bot.id] };
      const hidden = team.exchangeTurns?.[id] ?? [];
      const outline = row?.outline;
      if (!Array.isArray(outline)) {
        if (
          !active &&
          (previous[id] === true ||
            (!seen.has(id) && hidden.length === 0 && status?.completionUnread === true))
        )
          next[id] = true;
        continue;
      }
      const latest = outline.at(-1);
      const running = status?.running === true || row?.running === true;
      const end = running && !latest?.response ? outline.length - 2 : outline.length - 1;
      const closed = outline[end]?.turn ?? -1;
      if (active) {
        seen.set(id, Math.max(seen.get(id) ?? -1, closed));
        continue;
      }
      if (!seen.has(id)) {
        const unreadLatest =
          status?.completionUnread === true &&
          end === outline.length - 1 &&
          !hidden.includes(closed);
        seen.set(id, unreadLatest ? (outline[end - 1]?.turn ?? -1) : closed);
      }
      // DSH clears its flag when any new turn starts. Keep the read boundary
      // instead, so later private completions cannot erase an earlier reply.
      for (let i = end; i >= 0 && outline[i].turn > seen.get(id)!; i -= 1) {
        if (hidden.includes(outline[i].turn)) continue;
        next[id] = true;
        break;
      }
    }
    for (const id of seen.keys()) if (!parts.has(id)) seen.delete(id);
    for (const id of rows.keys()) if (!parts.has(id)) rows.delete(id);
    return next;
  }
  return { sync, project, currentPart };
}
