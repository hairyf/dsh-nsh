// DS Bot e818174f1 member-status.js, typed for the NSH team snapshot.
import type { Member, Team } from "../../shared/api";
// Only work in this group counts here; work elsewhere shows on the Bot's own chat
// (its 'in {group}' island pod and sidebar group tag), not in every group it is in (#473).
export function memberWork(room: Member, work: Team["work"] = {}, computer?: Team["computerLive"]) {
  const here = work.rooms?.[room.id] ?? [];
  const asks = Object.values(computer?.asks ?? {});
  const seen = new Set<string>();
  const out = [];
  for (const id of room.members ?? []) {
    if (seen.has(id)) continue;
    seen.add(id);
    const approvals = (work.approvals ?? []).filter(
      (entry) => entry.botId === id && (entry.roomId === undefined || entry.roomId === room.id),
    );
    const computerAsks = asks.filter((ask) => ask.botId === id && ask.roomId === room.id);
    const local = here.find((entry) => entry.botId === id);
    const doing = local ? { ...local, roomId: room.id } : undefined;
    const waiting = approvals.length > 0 || computerAsks.length > 0;
    out.push({
      id,
      approvals,
      computerAsks,
      doing,
      here: local !== undefined,
      state: waiting ? "ask" : doing ? "work" : "idle",
    });
  }
  return out;
}
