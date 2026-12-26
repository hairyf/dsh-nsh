export type DraftComment = { comment: string; text: string } & (
  { kind: "browser"; title: string; url: string } |
  { kind: "code"; path: string; start: number; end: number; side?: "old" | "new"; scope?: string }
);

export function commentLabel(item: DraftComment) {
  if (item.kind === "browser") return item.title || item.url;
  const range = item.start === item.end ? item.start : `${item.start}-${item.end}`;
  return `${item.path}#L${range}${item.side ? ` (${item.side})` : ""}`;
}

export function formatComment(item: DraftComment) {
  const label = item.kind === "browser" ? [item.title, item.url].filter(Boolean).join("\n") : commentLabel(item);
  const fence = "`".repeat((item.text.match(/`{3,}/g) ?? []).reduce((n, s) => Math.max(n, s.length + 1), 3));
  return `${label}\n${fence}\n${item.text}\n${fence}\nComment: ${item.comment}`;
}
