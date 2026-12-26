// Ported from references/nsh-longbridge-ai/app/markdown.tsx @ 9073405601b8314596bcfbd18c2982fd7b2c96bb
import { computed, signal, Scroll, Text, View, Clipboard, openUrl, type JSX } from "nsh";
import { WorkspaceImage } from "./workspace-image";
import { splitWorkspaceImages } from "./markdown-images";
import { ChartView } from "./visuals";
import { Markdown as GalleryMarkdown } from "./gallery-markdown";
import type { DshStore } from "../../shared/app-store";
import { c, Button, Icon, Enter, isDark, copyFeedback } from "./ui";
import { highlight, type CodeToken } from "./code";

export type Block = {
  kind: string;
  text: string;
  label?: string;
  level?: number;
  lang?: string;
  rows?: string[][];
  align?: ("left" | "center" | "right")[];
  items?: { text: string; marker: string; depth: number; checked?: boolean }[];
};
function fencedChunks(source: string): { code: boolean; text: string }[] {
  const chunks: { code: boolean; text: string }[] = [];
  let current = "",
    closing: RegExp | undefined;
  for (const line of source.match(/[^\n]*\n|[^\n]+$/g) || []) {
    if (closing) {
      current += line;
      if (closing.test(line.replace(/\r?\n$/, ""))) {
        chunks.push({ code: true, text: current });
        current = "";
        closing = undefined;
      }
    } else {
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (current) chunks.push({ code: false, text: current });
        current = line;
        closing = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`);
      } else current += line;
    }
  }
  if (current) chunks.push({ code: !!closing, text: current });
  return chunks;
}
export function blocks(source: string, streaming = false): Block[] {
  const separated = fencedChunks(source)
    .map(({ text, code }) => {
      if (code) return text;
      let chunk = text;
      if (streaming) chunk = chunk.replace(/<x-widget\b[^>]*$/g, "");
      return chunk.replace(
        /<x-widget\b[^>]*\bsrc=["']widget:\/\/[^"']+["'][^>]*>(?:\s*<\/x-widget>)?|widget:\/\/[^\s"'<>，。；）]+/g,
        (match, offset) => {
          if (
            streaming &&
            match.startsWith("widget://") &&
            offset + match.length === chunk.length
          )
            return "";
          const trimmed = match.startsWith("widget://")
            ? match.replace(/[.,;:)]+$/g, "")
            : match;
          return `\n${trimmed}\n${match.slice(trimmed.length)}`;
        },
      );
    })
    .join("");
  const lines = separated.replace(/\r/g, "").split("\n");
  const result: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    if (!line.trim()) continue;
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      const lang = fence[2].trim();
      const closing = new RegExp(
        `^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`,
      );
      const body: string[] = [];
      while (i < lines.length && !closing.test(lines[i])) body.push(lines[i++]);
      if (i < lines.length) i++;
      result.push({
        kind: lang === "vis-chart" ? "chart" : "code",
        text: body.join("\n"),
        lang,
      });
      continue;
    }
    if (/^\s*(?:<x-widget\b|widget:\/\/)/.test(line)) {
      result.push({ kind: "widget", text: line });
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)/.exec(line);
    if (heading) {
      result.push({
        kind: "heading",
        text: heading[2],
        level: heading[1].length,
      });
      continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      result.push({ kind: "rule", text: "" });
      continue;
    }
    if (line.includes("|") && i < lines.length && tableSeparator(lines[i])) {
      const separator = lines[i++];
      const align = tableCells(separator).map((cell) =>
        /^:-+:$/.test(cell)
          ? ("center" as const)
          : /^-+:$/.test(cell)
            ? ("right" as const)
            : ("left" as const),
      );
      const group = [line];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|"))
        group.push(lines[i++]);
      result.push({
        kind: "table",
        text: [group[0], separator, ...group.slice(1)].join("\n"),
        rows: group.map(tableCells),
        align,
      });
      continue;
    }
    if (/^\s*(?:[-*+] |\d+[.)] )/.test(line)) {
      const group = [line];
      while (
        i < lines.length &&
        /^(?:\s*(?:[-*+] |\d+[.)] )|\s{2,}\S)/.test(lines[i])
      )
        group.push(lines[i++]);
      const items: NonNullable<Block["items"]> = [];
      for (const row of group) {
        const entry = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(
          row,
        );
        if (entry)
          items.push({
            text: entry[4],
            marker: /^\d/.test(entry[2]) ? entry[2] : "•",
            depth: Math.min(
              4,
              Math.floor(entry[1].replace(/\t/g, "  ").length / 2),
            ),
            checked:
              entry[3] === undefined
                ? undefined
                : entry[3].toLowerCase() === "x",
          });
        else if (items.length)
          items[items.length - 1].text += "\n" + row.trim();
      }
      result.push({ kind: "list", text: group.join("\n"), items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const group = [line.replace(/^\s*>\s?/, "")];
      while (i < lines.length && /^\s*>/.test(lines[i]))
        group.push(lines[i++].replace(/^\s*>\s?/, ""));
      result.push({ kind: "quote", text: group.join("\n") });
      continue;
    }
    const group = [line];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|```|\||>|[-*+]\s|\d+\.\s|widget:\/\/|<x-widget)/.test(
        lines[i],
      )
    )
      group.push(lines[i++]);
    result.push({
      kind: "paragraph",
      text: group
        .map(
          (line, index) =>
            line.replace(/ {2}$/, "") +
            (index === group.length - 1 ? "" : / {2}$/.test(line) ? "\n" : " "),
        )
        .join(""),
    });
  }
  return result;
}
export function tableCells(line: string): string[] {
  let value = line.trim();
  if (value.startsWith("|")) value = value.slice(1);
  if (value.endsWith("|") && !value.endsWith("\\|")) value = value.slice(0, -1);
  const cells: string[] = [];
  let cell = "",
    code = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === "\\" && value[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (char === "`") {
      code = !code;
      cell += char;
    } else if (char === "|" && !code) {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}
function tableSeparator(line: string): boolean {
  const cells = tableCells(line);
  return (
    cells.length > 1 &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s/g, "")))
  );
}
const safeOpen = (url: string) => {
  void openUrl(url).catch((e) => console.warn(String(e)));
};
export function inline(
  text: string,
  references: any[] = [],
  onSymbol?: (symbol: string) => void,
  depth = 0,
): JSX.Element[] {
  if (depth > 8) return [<Text>{text}</Text>];
  const parts = text.split(
    /(\\[\\`*{}[\]()#+.!_>~-]|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*|_[^_\n]+_|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|\[citation\s+\d+\]|\[stock\s+[^\]]+\]|<https?:\/\/[^>]+>)/,
  );
  return parts.filter(Boolean).map((part) => {
    if (part.startsWith("\\")) return <Text>{part.slice(1)}</Text>;
    if (part.startsWith("**") || part.startsWith("__"))
      return (
        <Text style={{ fontWeight: "600", color: c.text }}>
          {inline(part.slice(2, -2), references, onSymbol, depth + 1)}
        </Text>
      );
    if (part.startsWith("~~"))
      return (
        <Text style={{ textDecorationLine: "line-through", color: c.muted }}>
          {inline(part.slice(2, -2), references, onSymbol, depth + 1)}
        </Text>
      );
    if (part.startsWith("*") || part.startsWith("_"))
      return (
        <Text style={{ fontStyle: "italic" }}>
          {inline(part.slice(1, -1), references, onSymbol, depth + 1)}
        </Text>
      );
    if (part.startsWith("`"))
      return (
        <Text
          style={{
            fontFamily: "monospace",
            color: isDark() ? "#d8c8ef" : "#704a91",
            fontSize: 13.5,
            backgroundColor: c.elevated,
          }}
        >
          {part.slice(1, -1)}
        </Text>
      );
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(part);
    if (link || /^<https?:/.test(part)) {
      const url = link ? link[2] : part.slice(1, -1);
      return (
        <Text
          role="link"
          onPress={() => safeOpen(url)}
          style={{ color: c.blue, textDecorationLine: "underline" }}
        >
          {link ? inline(link[1], references, onSymbol, depth + 1) : url}
        </Text>
      );
    }
    return <Text>{part}</Text>;
  });
}
function CodeBlock(p: { block: Block }) {
  const { copied, confirm } = copyFeedback();
  const wrap = signal(false);
  const lines = () => p.block.text.split("\n").length;
  const colors = (): Record<CodeToken["kind"], string> =>
    isDark()
      ? {
          plain: "#dedee5",
          keyword: "#c3a3ef",
          string: "#a9d3ad",
          number: "#e5bd91",
          comment: "#83838e",
          property: "#a7c7ef",
          punctuation: "#a1a1ad",
        }
      : {
          plain: "#34343f",
          keyword: "#8554b7",
          string: "#427d4e",
          number: "#ab6629",
          comment: "#898994",
          property: "#386da6",
          punctuation: "#777784",
        };
  const code = () => (
    <Text
      style={{
        userSelect: "text",
        fontFamily: "monospace",
        fontSize: 12.5,
        lineHeight: 22,
        color: c.text,
        flex: wrap() ? 1 : undefined,
        paddingVertical: 15,
        paddingRight: 20,
      }}
    >
      {highlight(p.block.text, p.block.lang || "").map((token) => (
        <Text style={{ color: colors()[token.kind] }}>{token.text}</Text>
      ))}
    </Text>
  );
  const content = () => (
    <View style={{ flexDirection: "row", minWidth: "100%" }}>
      <Text
        style={{
          userSelect: "none",
          fontFamily: "monospace",
          fontSize: 11,
          lineHeight: 22,
          color: c.faint,
          textAlign: "right",
          width: 40,
          paddingRight: 12,
          paddingVertical: 15,
        }}
      >
        {Array.from({ length: lines() }, (_, i) => String(i + 1)).join("\n")}
      </Text>
      {code()}
    </View>
  );
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: 12,
        overflow: "hidden",
        backgroundColor: isDark() ? "#161618" : "#f7f7f9",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingVertical: 5,
          borderBottomWidth: 1,
          borderBottomColor: c.line,
          backgroundColor: c.surface,
          gap: 4,
        }}
      >
        <Text
          style={{ flex: 1, fontSize: 11, fontWeight: "600", color: c.muted }}
        >
          {(p.block.lang || "TEXT").toUpperCase()}
        </Text>
        <Button
          size="small" variant="ghost"
          label={wrap() ? "不换行" : "自动换行"}
          selected={wrap()}
          onPress={() => wrap.set(!wrap())}
        />
        <Button
          size="small" variant="ghost"
          icon={copied() ? "check" : "copy"}
          label={copied() ? "已复制" : "复制代码"}
          onPress={() => {
            void Clipboard.writeText(p.block.text);
            confirm();
          }}
        />
      </View>
      <Scroll style={{ height: Math.min(390, lines() * 22 + 30) }}>
        <If when={wrap()} else={<Scroll horizontal>{content()}</Scroll>}>
          {content()}
        </If>
      </Scroll>
    </View>
  );
}
function DataTable(p: {
  block: Block;
  store: DshStore;
  references?: any[];
  onSymbol?: (symbol: string) => void;
}) {
  const available = signal(640);
  const widths = computed(() => {
    const rows = p.block.rows || [],
      count = Math.max(...rows.map((row) => row.length), 1);
    const values = Array.from({ length: count }, (_, i) =>
      Math.max(
        110,
        Math.min(
          280,
          Math.max(
            ...rows.map(
              (row) => (row[i] || "").replace(/[^\x00-\xff]/g, "aa").length,
            ),
            8,
          ) *
            7 +
            32,
        ),
      ),
    );
    const total = values.reduce((a, b) => a + b, 0);
    return values.map((n) =>
      Math.round(n + Math.max(0, available() - total) / count),
    );
  });
  return (
    <View
      onLayout={(e) => {
        const { width } = e.bounds.size;
        if (Math.abs(available() - width) > 1) available.set(width);
      }}
      style={{ gap: 7, width: "100%" }}
    >
      <Scroll horizontal style={{ width: "100%" }}>
        <View
          style={{
            borderWidth: 1,
            borderColor: c.line,
            borderRadius: 12,
            overflow: "hidden",
            width: widths().reduce((a, b) => a + b, 0),
          }}
        >
          <Each of={p.block.rows || []} key={(_, i) => i}>
            {(row, i) => (
              <View
                class={isDark() ? "hover:bg-zinc-800" : "hover:bg-zinc-100"}
                style={{
                  flexDirection: "row",
                  backgroundColor:
                    i() === 0 ? c.elevated : i() % 2 ? c.surface : c.bg,
                  borderBottomWidth:
                    i() === (p.block.rows?.length || 0) - 1 ? 0 : 1,
                  borderBottomColor: c.line,
                }}
              >
                <Each of={widths()} key={(_, i) => i}>
                  {(width, column) => (
                    <Text
                      style={{
                        userSelect: "text",
                        width: width(),
                        paddingHorizontal: 15,
                        paddingVertical: 12,
                        color: i() === 0 ? c.muted : c.text,
                        fontSize: i() === 0 ? 12 : 14,
                        fontWeight: i() === 0 ? "600" : "400",
                        lineHeight: 23,
                        textAlign: p.block.align?.[column()] || "left",
                      }}
                    >
                      {inline(row()[column()] || "", p.references, p.onSymbol)}
                    </Text>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
        <Text style={{ flex: 1, fontSize: 10, color: c.faint }}>
          {Math.max(0, (p.block.rows?.length || 1) - 1)} 行 · {widths().length}{" "}
          列
          {widths().reduce((a, b) => a + b, 0) > available() + 2
            ? " · 横向滚动查看更多"
            : ""}
        </Text>
        <Button
          size="small" variant="ghost"
          icon="copy"
          label="复制表格"
          onPress={() => {
            void Clipboard.writeText(
              (p.block.rows || []).map((row) => row.join("\t")).join("\n"),
            );
            p.store.showNotice("已复制", "可粘贴到电子表格");
          }}
        />
        <Button
          size="small" variant="ghost"
          icon="download"
          label="CSV"
          onPress={() => {
            const csv = (p.block.rows || [])
              .map((row) =>
                row
                  .map((cell) => '"' + cell.replace(/"/g, '""') + '"')
                  .join(","),
              )
              .join("\n");
            const out = p.store.call<{path:string}>("markdown/export", {
              title: "table",
              format: "csv",
              markdown: "\ufeff" + csv,
            });
            if (out) p.store.showNotice("已导出", out.path);
          }}
        />
      </View>
    </View>
  );
}
function MarkdownBlock(p: {
  block: Block;
  secondary?: boolean;
  density?: "detail";
  streaming?: boolean;
  store: DshStore;
  references?: any[];
  onSymbol?: (symbol: string) => void;
}) {
  const kind = p.block.kind;
  if (kind === "workspace-image")
    return <WorkspaceImage store={p.store} path={p.block.text} alt={p.block.label ?? ""} />;
  if (kind === "rule")
    return (
      <View
        style={{ height: 1, backgroundColor: c.line, marginVertical: 12 }}
      />
    );
  if (kind === "chart") {
    const spec = computed(() => {
      try {
        return JSON.parse(p.block.text);
      } catch {
        return null;
      }
    });
    return (
      <If
        when={!!spec()}
        else={
          <View
            style={{
              padding: 18,
              borderRadius: 12,
              backgroundColor: c.surface,
              borderWidth: 1,
              borderColor: c.line,
            }}
          >
            <Text style={{ fontSize: 12, color: c.muted }}>
              {p.streaming ? "正在整理图表数据…" : "图表数据无法解析"}
            </Text>
            <If when={!p.streaming}>
              <Text
                style={{
                  userSelect: "text",
                  fontSize: 11,
                  color: c.faint,
                  lineHeight: 19,
                  marginTop: 8,
                }}
              >
                {p.block.text}
              </Text>
            </If>
          </View>
        }
      >
        <ChartView store={p.store} spec={spec()} />
      </If>
    );
  }
  if (kind === "widget") return <Text style={{userSelect:"text"}}>{p.block.text}</Text>;
  if (kind === "code") return <CodeBlock block={p.block} />;
  if (kind === "table")
    return (
      <DataTable store={p.store}
        block={p.block}
        references={p.references}
        onSymbol={p.onSymbol}
      />
    );
  if (kind === "list")
    return (
      <View style={{ gap: 7, paddingVertical: 2 }}>
        <Each of={p.block.items || []} key={(_, i) => i}>
          {(item) => (
            <View
              style={{
                flexDirection: "row",
                paddingLeft: item().depth * 20,
                gap: 8,
              }}
            >
              <View style={{ width: 21, paddingTop: 2, alignItems: "center" }}>
                <If
                  when={item().checked !== undefined}
                  else={
                    <Text
                      style={{ color: c.muted, fontSize: 14, lineHeight: 26 }}
                    >
                      {item().marker}
                    </Text>
                  }
                >
                  <View
                    style={{
                      width: 14,
                      height: 14,
                      marginTop: 5,
                      borderWidth: 1,
                      borderColor: c.faint,
                      borderRadius: 4,
                      backgroundColor: item().checked
                        ? c.accent
                        : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <If when={item().checked}>
                      <Icon name="check" size={11} tint={c.onAccent} />
                    </If>
                  </View>
                </If>
              </View>
              <Text
                style={{
                  userSelect: "text",
                  flex: 1,
                  fontSize: p.density === "detail" ? 13 : 15,
                  lineHeight: p.density === "detail" ? 24 : 28,
                  color: item().checked ? c.muted : c.text,
                }}
              >
                {inline(item().text, p.references, p.onSymbol)}
              </Text>
            </View>
          )}
        </Each>
      </View>
    );
  if (kind === "quote")
    return (
      <View
        style={{
          backgroundColor: c.surface,
          borderLeftWidth: 3,
          borderLeftColor: isDark() ? "#64646d" : "#b6b6c0",
          paddingHorizontal: 17,
          paddingVertical: 13,
          borderTopRightRadius: 8,
          borderBottomRightRadius: 8,
        }}
      >
        <Text
          style={{ userSelect: "text", fontSize: p.density === "detail" ? 13 : 14, lineHeight: p.density === "detail" ? 24 : 26, color: c.muted }}
        >
          {inline(p.block.text, p.references, p.onSymbol)}
        </Text>
      </View>
    );
  // Gallery handles image zoom and equations not implemented by Longbridge's inline parser.
  const math = () => p.store.settings().mathRendering !== "source";
  const rich = () => /!\[[^\]]*\]\(/.test(p.block.text) || (math() && /\$[^$]+\$/.test(p.block.text));
  const size = () => p.store.settings().chatTextSize;
  return (
    <If when={rich()} else={<Text
      style={{
        userSelect: "text",
        color: p.secondary ? c.muted : c.text,
        fontSize: p.density === "detail" ? (kind === "heading" ? 14 : 13) :
          kind === "heading"
            ? p.block.level === 1
              ? 25
              : p.block.level === 2
                ? 21
                : 17
            : p.secondary ? 14 : size() === "compact" ? 14 : size() === "large" ? 18 : 15,
        lineHeight: p.density === "detail" ? 24 : kind === "heading" ? (p.block.level === 1 ? 36 : 31) : p.secondary ? 21 : 28,
        fontWeight: kind === "heading" ? "600" : "400",
        letterSpacing: kind === "heading" ? -0.35 : 0.1,
        marginTop: kind === "heading" ? 14 : 0,
        marginBottom: kind === "heading" ? 1 : 0,
      }}
    >
      {inline(p.block.text, p.references, p.onSymbol)}
    </Text>}>
      <GalleryMarkdown md={p.block.text} id={kind} math={math()} streaming={p.streaming} />
    </If>
  );
}
export function Markdown(p: {
  text: string;
  secondary?: boolean;
  density?: "detail";
  streaming?: boolean;
  store: DshStore;
  references?: any[];
  onSymbol?: (symbol: string) => void;
}) {
  let previous: Block[] = [];
  const parsed = computed(() => {
    const next = blocks(p.text, p.streaming).flatMap(splitWorkspaceImages).map((b, i) =>
      previous[i]?.kind === b.kind &&
      previous[i]?.text === b.text &&
      previous[i]?.label === b.label &&
      previous[i]?.lang === b.lang &&
      previous[i]?.level === b.level
        ? previous[i]
        : b,
    );
    previous = next;
    return next;
  });
  return (
    <View style={{ gap: p.density === "detail" ? 16 : p.secondary ? 8 : 17 }}>
      <Each of={parsed()} key={(block, index) => `${index}:${block.kind}`}>
        {(block) => (
          <Enter enabled={!!p.streaming && block().kind !== "workspace-image"} distance={10}>
            <MarkdownBlock store={p.store} secondary={p.secondary} density={p.density}
              block={block()}
              streaming={p.streaming}
              references={p.references}
              onSymbol={p.onSymbol}
            />
          </Enter>
        )}
      </Each>
    </View>
  );
}
