export type Translate = (zh: string, en: string) => string;
export type Scope = "all" | "staged" | "unstaged" | "session";
export type { ReviewFile, ReviewSnapshot } from "../../../../shared/contracts/models";
export interface ReviewComment {
  line: number;
  side: "old" | "new";
  text: string;
  code: string;
}
