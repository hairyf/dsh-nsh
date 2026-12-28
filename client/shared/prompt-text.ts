export const withoutAppNotes = (text: string) => text.replace(/<dsh-note>[\s\S]*?<\/dsh-note>\n?/g, "");

export function splitQuote(original: string) {
  const text = withoutAppNotes(original);
  const end = text.startsWith("> ") ? text.indexOf("\n\n") : -1;
  return end < 0 ? { quote: "", body: text } : { quote: text.slice(2, end).replace(/\n> /g, "\n"), body: text.slice(end + 2) };
}
