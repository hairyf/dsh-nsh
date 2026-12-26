import { expect, test } from "bun:test";
import { browserQuoteLabel, splitComments } from "../../app/features/chat/message-context";
import { formatComment } from "../../shared/draft-comments";

test("sent comments retain source and embedded fences without consuming a quote or prompt", () => {
  const browser = { kind: "browser", title: "Page", url: "https://example.org/", text: "div ```\n\ncontinued", comment: "fix\nthis" } as const;
  const code = { kind: "code", path: "src/x.ts", start: 1, end: 3, side: "old", text: "a\nb", comment: "why?" } as const;
  const rest = "> normal quote\n\nquestion";
  expect(splitComments([formatComment(browser), formatComment(code), rest].join("\n\n"))).toEqual({ rest, comments: [
    { source: "Page\nhttps://example.org/", text: browser.text, comment: browser.comment },
    { source: "src/x.ts#L1-3 (old)", text: code.text, comment: code.comment },
  ] });
  expect(splitComments(formatComment(browser)).rest).toBe("");
});

test("ordinary messages and unfinished fences stay visible; browser quotes use title or URL", () => {
  for (const rest of ["> ordinary\n\nprompt", "https://example.org/\n```\nunfinished", "intro\n```\ncode\n```\nComment: hi"]) {
    expect(splitComments(rest)).toEqual({ rest, comments: [] });
  }
  expect(browserQuoteLabel("ordinary\nquote")).toBe("");
  expect(browserQuoteLabel("Page\nhttps://example.org/\ndiv content")).toBe("Page");
  expect(browserQuoteLabel("https://example.org/\ndiv content")).toBe("https://example.org/");
});
