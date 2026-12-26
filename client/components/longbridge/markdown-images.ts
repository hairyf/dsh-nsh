import type { Block } from "./markdown";

// Generated replies often use ordinary links for screenshots. Leave web URLs,
// inline code and non-image links to the usual Markdown renderer.
export function splitWorkspaceImages(block: Block): Block[] {
  if (block.kind !== "paragraph" || !block.text.includes("](")) return [block];
  const token = /(`+)[\s\S]*?\1|!?\[([^\]\n]*)\]\(\s*(?:<([^<>\n]+)>|((?:[^\s()]|\([^()\n]*\))+))(?:\s+"[^"\n]*")?\s*\)/g;
  const parts: Block[] = [];
  let start = 0;
  function prose(end: number) {
    const text = block.text.slice(start, end).trim();
    if (text && !/^[·•|]$/.test(text)) parts.push({ ...block, text });
  }
  for (const match of block.text.matchAll(token)) {
    const index = match.index!;
    if (match[1] || block.text[index - 1] === "\\" || block.text[index - 1] === "!") continue;
    let path = (match[3] ?? match[4]).replace(/\\/g, "/").replace(/^file:\/\/(?=\/)/i, "");
    try { path = decodeURIComponent(path); } catch { /* literal percent in filename */ }
    path = path.replace(/^\/(?=[a-z]:\/)/i, "");
    if (/^\/\/|\0/.test(path) || (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:\//i.test(path))) continue;
    if (!/\.(?:png|jpe?g|gif|webp)$/i.test(path)) continue;
    prose(index);
    parts.push({ kind: "workspace-image", text: path, label: match[2] });
    start = index + match[0].length;
  }
  if (!parts.length) return [block];
  prose(block.text.length);
  return parts;
}
