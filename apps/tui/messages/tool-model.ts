import type { JsonValue, ToolCallView } from "../../../shared/domain-types";
import { truncateCells } from "../utils/cells.ts";
import { cleanText, foldLines } from "./transcript-model.ts";

function record(value: JsonValue) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
}

function stringField(value: JsonValue | undefined) {
  return typeof value === "string" ? cleanText(value) : "";
}

export function terminal(tool: ToolCallView) {
  return tool.cardKind === "command" || /^(bash|shell|powershell|run_command)$/i.test(tool.name);
}

export function verdict(tool: ToolCallView) {
  if (!terminal(tool) || tool.status === "running") return;
  const meta = record(tool.resultMeta);
  const exit = meta?.exitCode;
  const signal = meta?.signal;
  return {
    exit: typeof exit === "number" && exit !== 0 ? exit : undefined,
    signal: typeof signal === "number" || typeof signal === "string" ? cleanText(String(signal)) : undefined,
  };
}

// summary and argsPreview are single-line pointers. The full command really
// lives in metadata; folding a pointer instead silently loses the script.
export function toolTitle(tool: ToolCallView, foldTerminal: boolean, expanded: boolean, marker: (n: number) => string) {
  const args = record(tool.metadata);
  const shell = terminal(tool);
  let detail = shell ? stringField(args?.command) || stringField(args?.cmd) :
    stringField(args?.file_path) || stringField(args?.path) || stringField(args?.pattern) || stringField(args?.query);
  if (!detail) detail = cleanText(tool.summary !== tool.name ? tool.summary : tool.argsPreview);
  if (!shell && detail.length > 480) {
    detail = detail.slice(0, /[\udc00-\udfff]/.test(detail[480]) ? 479 : 480) + "…";
  }
  let hidden = 0;
  if (!expanded && (!shell || foldTerminal)) {
    const first = detail.indexOf("\n");
    if (first >= 0) {
      for (let at = first; at >= 0 && at + 1 < detail.length; at = detail.indexOf("\n", at + 1)) hidden++;
      detail = detail.slice(0, first);
    }
  }
  return { detail: expanded ? detail : foldLines(detail, marker), hidden };
}

export function toolArgs(tool: ToolCallView) {
  const args = record(tool.metadata);
  if (!args) return cleanText(tool.argsPreview);
  // The expanded terminal header already carries the command itself.
  const rest = terminal(tool) ? Object.fromEntries(Object.entries(args).filter(([key]) => key !== "cmd" && key !== "command")) : args;
  return Object.keys(rest).length ? cleanText(JSON.stringify(rest, null, 2)) : "";
}

function outputLine(raw: string) {
  const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
  return cleanText(text.slice(text.lastIndexOf("\r") + 1)).replace(/\t/g, "    ");
}

export function toolOutput(text: string, running: boolean, expanded: boolean, columns: number) {
  const lines: string[] = [];
  let total = 0;
  if (running) {
    // A scrolling tail: scan back for the newest lines only. Older lines
    // count toward the header but are never split, cleaned or measured.
    let end = text.endsWith("\n") ? text.length - 1 : text.length;
    while (end >= 0 && text.length) {
      const start = end ? text.lastIndexOf("\n", end - 1) + 1 : 0;
      if (total < (expanded ? 200 : 8)) lines.push(truncateCells(outputLine(text.slice(start, end)), columns));
      total++;
      end = start - 1;
    }
    lines.reverse();
  } else {
    const source = text.trimEnd();
    for (let start = 0; start < source.length;) {
      const at = source.indexOf("\n", start);
      const end = at < 0 ? source.length : at;
      if (total < (expanded ? 400 : 4)) {
        const line = outputLine(source.slice(start, end));
        lines.push(expanded ? line : truncateCells(line, columns));
      }
      total++;
      start = end + 1;
    }
    // A fourth line costs the same as a fold hint, so show it directly.
    if (!expanded && total > 4) lines.pop();
  }
  return { lines, omitted: total - lines.length, total };
}
