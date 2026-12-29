import type {
  ReviewFile as FileData,
  ReviewSnapshot as SnapshotData,
} from "../../../shared/contracts/models";
import type { GitPushTarget } from "../ssh-workspace/rpc";

export type Translate = (zh: string, en: string) => string;
export type Scope = "all" | "staged" | "unstaged" | "session";
export interface ReviewFile extends FileData {
  discardable?: boolean;
  indexStatus?: string;
  worktreeStatus?: string;
  unsupported?: boolean;
  pending?: boolean;
  problem?: string;
  parts?: [ReviewFile, ReviewFile];
}
export interface ReviewSnapshot extends SnapshotData {
  files: ReviewFile[];
  writable?: boolean;
  hasStaged?: boolean;
  head?: string;
  push?: GitPushTarget | null;
  isRepo?: boolean;
  truncated?: boolean;
}
export type ReviewComment = Extract<import("../../../shared/draft-comments").DraftComment, { kind: "code" }> & { side: "old" | "new" };
