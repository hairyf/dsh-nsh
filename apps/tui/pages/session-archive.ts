import type { SessionSummary } from "../../../shared/domain-types";

type Row = Pick<SessionSummary, "id" | "backend" | "state" | "archived" | "heldByPid" | "updatedAt" | "title" | "cwd">;
export interface ArchiveReview {
  row: Row;
  owner: string;
}

export function canArchive(row: Row, active: string | null, ready: boolean) {
  return ready && row.backend === "dsh" && !!row.id && row.id !== active && row.heldByPid === null &&
    typeof row.archived === "boolean" && (row.state === "idle" || row.state === "error");
}

// canDelete controls permanent deletion only. The host checks the opaque owner
// again on archive; never retry against a new owner or request an implicit toggle.
export function archiveRequest(review: ArchiveReview, current: Row | undefined, active: string | null, ready: boolean) {
  const { row, owner } = review;
  if (typeof owner !== "string" || !owner.trim() || owner === "shell" || !current || !canArchive(current, active, ready) ||
      current.id !== row.id || current.archived !== row.archived || current.updatedAt !== row.updatedAt ||
      current.title !== row.title || current.cwd !== row.cwd || current.state !== row.state) return null;
  return { sessionId: row.id, owner, value: !row.archived, stopActivity: false };
}

export function archiveAcknowledged(review: ArchiveReview, reply: { sessionId: string; flag: string; value: boolean } | null) {
  return reply?.sessionId === review.row.id && reply.flag === "archive" && reply.value === !review.row.archived;
}
