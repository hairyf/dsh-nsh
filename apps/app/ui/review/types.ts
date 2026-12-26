export type Translate = (zh: string, en: string) => string;
export type Scope = "all" | "staged" | "unstaged" | "session";
export type { ReviewFile, ReviewSnapshot } from "../../../../shared/contracts/models";
export type ReviewComment = Extract<import("../../../../shared/draft-comments").DraftComment, { kind: "code" }> & { side: "old" | "new" };
