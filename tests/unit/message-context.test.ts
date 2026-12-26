import { expect, test } from "bun:test";
import { splitComments } from "../../apps/app/ui/chat/message-context";
import { formatComment } from "../../shared/draft-comments";

test("sent comments retain source and embedded fences without consuming a quote or prompt", () => {
  const other = { kind: "code", path: "y.ts", start: 2, end: 2, text: "div ```\n\ncontinued", comment: "fix\nthis" } as const;
  const code = { kind: "code", path: "src/x.ts", start: 1, end: 3, side: "old", text: "a\nb", comment: "why?" } as const;
  const rest = "> normal quote\n\nquestion";
  expect(splitComments([formatComment(other), formatComment(code), rest].join("\n\n"))).toEqual({ rest, comments: [
    { source: "y.ts#L2", text: other.text, comment: other.comment },
    { source: "src/x.ts#L1-3 (old)", text: code.text, comment: code.comment },
  ] });
  expect(splitComments(formatComment(other)).rest).toBe("");
});

test("ordinary messages and unfinished fences stay visible", () => {
  for (const rest of ["> ordinary\n\nprompt", "https://example.org/\n```\nunfinished", "intro\n```\ncode\n```\nComment: hi"]) {
    expect(splitComments(rest)).toEqual({ rest, comments: [] });
  }
});
