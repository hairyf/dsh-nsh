import type {
  ReviewFile as FileData,
  ReviewSnapshot as SnapshotData,
} from "../../../shared/contracts/models";

export type Translate = (zh: string, en: string) => string;
export type Scope = "all" | "staged" | "unstaged" | "session";
export interface ReviewFile extends FileData {
  pending?: boolean;
  problem?: string;
  patchScope?: "staged" | "unstaged";
  parts?: [ReviewFile, ReviewFile];
}
export interface ReviewSnapshot extends SnapshotData {
  files: ReviewFile[];
  isRepo?: boolean;
  scoped?: boolean;
  truncated?: boolean;
}
export type ReviewComment = Extract<import("../../../shared/draft-comments").DraftComment, { kind: "code" }> & { side: "old" | "new" };
