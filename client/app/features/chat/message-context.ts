// Display-only parser for the existing formatComment wire format. Never change
// the source used by copy, edit, replay, or the model.
export interface CommentPreview { source: string; text: string; comment: string }

export function splitComments(original: string) {
  let rest = original;
  const comments: CommentPreview[] = [];
  while (rest) {
    const header = /^((?:[^\n]+\n)?https?:\/\/[^\s]+|[^\n]+#L\d+(?:-\d+)?(?: \((?:old|new)\))?)\n(`{3,})\n/.exec(rest);
    if (!header) break;
    const marker = `\n${header[2]}\nComment: `;
    const end = rest.indexOf(marker, header[0].length);
    if (end < 0) break;
    const tail = rest.slice(end + marker.length);
    const boundary = tail.indexOf("\n\n");
    const comment = boundary < 0 ? tail : tail.slice(0, boundary);
    if (!comment.trim()) break;
    comments.push({ source: header[1], text: rest.slice(header[0].length, end), comment });
    rest = boundary < 0 ? "" : tail.slice(boundary + 2);
  }
  return { comments, rest };
}

export function browserQuoteLabel(quote: string) {
  const match = /^(?:([^\n]+)\n)?(https?:\/\/[^\s]+)\n(?=\S)/.exec(quote);
  return match ? match[1] || match[2] : "";
}
