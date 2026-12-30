import { computed, openUrl, split } from "nsh";
import { TextView, type TextViewBlock, type TextViewInline, type TextViewProps } from "nsh/base";
import type { fileOpener } from "./file-opener";

export type FileLinks = ReturnType<typeof fileOpener>;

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
// unsupported targets in the native document, keeping formatted labels intact.
function filterLinks(content: TextViewInline[], files?: FileLinks) {
  for (let i = content.length - 1; i >= 0; i--) {
    const span = content[i];
    if ("content" in span && span.content) filterLinks(span.content, files);
    if (span.type !== "link") continue;
    const prev = content[i - 1];
    const unfinished =
      prev?.type === "text" &&
      /\]\(\s*<?$/.test(prev.text) &&
      span.content.length === 1 &&
      span.content[0].type === "text" &&
      span.content[0].text === span.url;
    if (unfinished || (!webLink(span.url) && !files?.resolve(span.url))) content.splice(i, 1, ...span.content);
  }
}

type TextColor = { start: number; end: number; color: string };

// Color text leaves only, never replace destinations or recreate the document
// from an unfiltered source. Links, inline code and embeds keep their own ink.
function colorText(
  content: TextViewInline[],
  ranges: TextColor[],
  offset = { at: 0 },
): TextViewInline[] {
  return content.flatMap<TextViewInline>((span) => {
    if (span.type !== "text") {
      if ("content" in span && span.content && span.type !== "link")
        return { ...span, content: colorText(span.content, ranges, offset) };
      offset.at++;
      return span;
    }
    const start = offset.at;
    offset.at += span.text.length;
    if (offset.at <= ranges[0].start) return span;
    const out: TextViewInline[] = [];
    let i = 0;
    for (const range of ranges) {
      const from = Math.max(i, range.start - start),
        to = Math.min(span.text.length, range.end - start);
      if (to <= from) continue;
      if (i < from) out.push({ type: "text", text: span.text.slice(i, from) });
      out.push({
        type: "textStyle",
        color: range.color,
        content: [{ type: "text", text: span.text.slice(from, to) }],
      });
      i = to;
    }
    if (i < span.text.length) out.push({ type: "text", text: span.text.slice(i) });
    return out;
  });
}

function colorableText(content: TextViewInline[]): string {
  return content
    .map((span) =>
      span.type === "text"
        ? span.text
        : "content" in span && span.content && span.type !== "link"
          ? colorableText(span.content)
          : "\uFFFC",
    )
    .join("");
}

export function MarkdownView(
  props: Omit<TextViewProps, "links" | "onLinkPress" | "html" | "document"> & {
    /** Sorted, disjoint ranges in one paragraph. Atomic non-text nodes count as one placeholder. */
    textColors?: (text: string) => TextColor[];
    decorate?: (document: ReturnType<typeof TextView.parse>) => void;
    files?: FileLinks;
  },
) {
  const [own, rest] = split(props, ["textColors", "files", "decorate"]);
  const parsed = computed(() => {
    const source = props.markdown ?? "";
    // Keep the incremental streaming path for documents without link syntax.
    if (!own.textColors && !own.decorate && !/[[<@]|https?:\/\/|www\./i.test(source)) return null;
    const doc = TextView.parse(source, props.options, props.extensions);
    const filter = (content: TextViewInline[]) => filterLinks(content, own.files);
    visitInlines(doc.blocks, filter);
    for (const note of doc.footnotes ?? []) visitInlines(note.children, filter);
    own.decorate?.(doc);
    return doc;
  });
  const text = computed(() => {
    const doc = parsed();
    const block = doc?.blocks[0];
    return own.textColors && doc?.blocks.length === 1 && block?.type === "paragraph"
      ? colorableText(block.content)
      : "";
  });
  const document = computed(() => {
    const doc = parsed();
    const block = doc?.blocks[0];
    const ranges = own.textColors?.(text());
    if (!doc || block?.type !== "paragraph" || !ranges?.length) return doc;
    return { ...doc, blocks: [{ ...block, content: colorText(block.content, ranges) }] };
  });
  return (
    <TextView
      {...rest}
      markdown={document() ? null : props.markdown}
      document={document()}
      onLinkPress={({ url }) => {
        if (webLink(url)) void openUrl(url).catch((error) => console.warn(String(error)));
        else {
          const path = own.files?.resolve(url);
          if (path) own.files?.workspace(path);
        }
      }}
    />
  );
}
