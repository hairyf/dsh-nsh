import { computed, openUrl } from "nsh";
import { TextView, type TextViewBlock, type TextViewInline, type TextViewProps } from "nsh/base";

// Validate the parsed destination but never round-trip the query through URL.
function webLink(url: string) {
  if (!/^https?:\/\/[^/\\?#]/i.test(url) || /[\s\\\p{Cc}]|%(?![a-f\d]{2})/iu.test(url))
    return false;
  try {
    return !!new URL(url).hostname;
  } catch {
    return false;
  }
}

function visitInlines(blocks: TextViewBlock[], visit: (content: TextViewInline[]) => void) {
  for (const block of blocks) {
    if ("content" in block && block.content) visit(block.content);
    if ("children" in block && block.children) visitInlines(block.children, visit);
    if (block.type === "details") visit(block.summary);
    if (block.type === "list") for (const item of block.items) visitInlines(item.children, visit);
    if (block.type === "table") {
      for (const row of [block.head, ...(block.rows ?? [])])
        for (const cell of row) visit(cell.content);
    }
  }
}

// A cut-off destination becomes a GFM bare link after literal `[label](`.
// Match only a long URL at a line end, never join lines or guess missing bytes.
// Ask NSH which candidates are prose (not code, images or math) before editing
// the display string. Message-level copy/export still get the original source.
export function markdownForDisplay(
  source: string,
  streaming = false,
  incompleteLabel = "链接不完整",
) {
  if (streaming || source.length < 128 || !source.includes("](")) return source;
  const tail = /\[([^\][\r\n]+)\]\(https?:\/\/[a-z\d%_+~.\-?=/&#:;,@!']{120,}…?(?=[ \t]*\r?$)/gim;
  if (!tail.test(source)) return source;
  // Distinguish repeated occurrences of the same URL inside and outside code.
  const marker = `https://cut.invalid/${source.length}/`;
  if (source.includes(marker)) return source;
  const probe = source.replace(tail, (match, label, offset) =>
    /[!\\]/.test(source[offset - 1]) || /https?:\/\/|www\.|[<>@]/i.test(label)
      ? match
      : `[${label}](${marker}${offset}`,
  );
  const prose = new Set<string>();
  visitInlines(TextView.parse(probe).blocks, (content) => {
    for (const [i, span] of content.entries()) {
      const prev = content[i - 1];
      if (span.type === "link" && prev?.type === "text" && prev.text.endsWith("]("))
        prose.add(span.url);
    }
  });
  return source.replace(tail, (match, label, offset) =>
    prose.has(marker + offset) ? `${label}（${incompleteLabel}）` : match,
  );
}

// TUI also emits OSC 8 hyperlinks, independently of onLinkPress. Remove
// non-web targets in the native document, keeping formatted labels intact.
function filterLinks(content: TextViewInline[]) {
  for (let i = content.length - 1; i >= 0; i--) {
    const span = content[i];
    if ("content" in span && span.content) filterLinks(span.content);
    if (span.type !== "link") continue;
    const prev = content[i - 1];
    const unfinished =
      prev?.type === "text" &&
      /\]\(\s*<?$/.test(prev.text) &&
      span.content.length === 1 &&
      span.content[0].type === "text" &&
      span.content[0].text === span.url;
    if (unfinished || !webLink(span.url)) content.splice(i, 1, ...span.content);
  }
}

export function MarkdownView(
  props: Omit<TextViewProps, "links" | "onLinkPress" | "html" | "document">,
) {
  const document = computed(() => {
    const source = props.markdown ?? "";
    // Keep the incremental streaming path for documents without link syntax.
    if (!/[[<@]|https?:\/\/|www\./i.test(source)) return null;
    const doc = TextView.parse(source, props.options, props.extensions);
    visitInlines(doc.blocks, filterLinks);
    for (const note of doc.footnotes ?? []) visitInlines(note.children, filterLinks);
    return doc;
  });
  return (
    <TextView
      {...props}
      markdown={document() ? null : props.markdown}
      document={document()}
      onLinkPress={({ url }) => {
        if (webLink(url)) void openUrl(url).catch((error) => console.warn(String(error)));
      }}
    />
  );
}
