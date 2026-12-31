import { cellWidth, truncateCells } from "../utils/cells.ts";
import { sanitizePastedText } from "../prompt/editor.ts";
import { localized } from "../utils/locale.ts";
import { splashWordmark } from "./launchpad-fonts.ts";

export function startupScene(settings: { launchpad?: boolean; minimal: boolean }, skip = false) {
  return !skip && settings.launchpad !== false && !settings.minimal ? "launchpad" : "chat";
}

export const PARAM_SEPARATOR = "  ·  ";
export const ACTION_GAP = 2;
export type Chip = { command: string; label: string; full?: string };

export function cardColumns(columns: number) {
  return Math.min(columns, Math.max(24, Math.min(columns - 4, 72)));
}

export function actionRightEdge(columns: number) {
  return Math.ceil((columns + cardColumns(columns)) / 2);
}

function fitChips(items: Chip[], budget: number, gap: number, padding = 0) {
  const visible: Chip[] = [];
  for (const item of items) {
    const width = cellWidth(item.label) + padding + (visible.length ? gap : 0);
    if (width > budget) break;
    visible.push(item);
    budget -= width;
  }
  return visible;
}

export function fitActions(items: Chip[], columns: number) {
  // Allow the row to extend left of the card, but keep both edge gutters.
  return fitChips(items, Math.min(columns - 4, actionRightEdge(columns)), ACTION_GAP, 2);
}

// launchpadActions: this client has a single backend and no star/update feed.
export function launchpadActions(lang: string, lastTitle: string | undefined, jobsRunning: boolean): Chip[] {
  const title = truncateCells((lastTitle ?? "").replace(/[\r\n]+/g, " ").trim(), 16);
  const items: Chip[] = [];
  if (title) items.push({ command: "continue", label: localized(lang, `Continue "${title}"`, `继续「${title}」`) });
  items.push(
    { command: "home", label: localized(lang, "Sessions & workspaces", "会话与工作区") },
    { command: "settings", label: localized(lang, "Settings", "设置") },
    jobsRunning ? { command: "jobs", label: localized(lang, "Background jobs", "后台任务") }
      : { command: "help", label: localized(lang, "Help", "帮助") },
  );
  return items;
}

export function collapseToSingleLine(text: string) {
  return sanitizePastedText(text).replace(/[\r\n]+/g, " ");
}

export function launchpadRing(params: Chip[], actions: Chip[], tipTarget: string, hasCwd: boolean) {
  return ["", ...params.map(p => p.command), ...actions.map(a => a.command),
    ...(tipTarget ? [tipTarget] : []), ...(hasCwd ? ["workspace"] : [])];
}

// Ink's round border occupies full terminal cells. A native one-pixel stroke
// has no cell of its own; use the same edge calculation as SuggestionCard.
export function cardEdges(width: number, title = "") {
  const inner = Math.max(0, width - 2);
  const lead = title ? `─ ${title} ` : "";
  const start = cellWidth(lead) + 1 <= inner ? lead : "";
  return { top: `╭${start}${"─".repeat(inner - cellWidth(start))}╮`, bottom: `╰${"─".repeat(inner)}╯` };
}

export function commandWindow(items: { name: string; description: string; usage?: string }[], index: number,
  width: number, maxVisible: number, lang: string, query = "") {
  const usable = Math.max(0, width - 4);
  const token = query.replace(/^\//, "").split(/[ \t]/).pop()?.toLowerCase() || "";
  const nameWidth = Math.min(Math.floor(usable * 0.4), items.reduce((n, item) => Math.max(n, cellWidth(item.name) + 5), 0));
  const above = Math.max(0, Math.min(index - Math.floor(maxVisible / 2), items.length - maxVisible));
  const rows = items.slice(above, above + maxVisible).map((item, offset) => {
    const selected = above + offset === index;
    const pad = " ".repeat(Math.max(1, nameWidth - cellWidth(item.name)));
    const heading = `${selected ? "❯" : " "} ${item.name}${pad}`;
    const usage = item.usage?.replace(/[\r\n]+/g, " ").trim();
    const hint = usage ? `${usage} ` : "";
    const label = truncateCells(heading + hint + item.description.replace(/[\r\n]+/g, " "), usable);
    // Highlight a prefix of the name or its final token, not an alias match.
    const start = token ? [0, item.name.lastIndexOf(" ") + 1, item.name.lastIndexOf("/") + 1]
      .find(at => item.name.slice(at).toLowerCase().startsWith(token)) : undefined;
    const from = start === undefined || selected ? 0 : 2 + start;
    const to = selected ? heading.length : start === undefined ? 0 : from + token.length;
    return { name: item.name, selected, label, before: label.slice(0, from), match: label.slice(from, to),
      dim: label.slice(to, heading.length + hint.length), description: label.slice(heading.length + hint.length) };
  });
  const below = items.length - above - rows.length;
  const footer = [above ? `↑${above}` : "", below ? `↓${below}` : ""].filter(Boolean).join(" · ");
  const title = localized(lang, `commands · ${items.length} items`, `命令 · 共 ${items.length} 项`);
  return { rows, footer, ...cardEdges(width, title) };
}

// Shorten the largest flexible field first. Never show a partial permission name.
export function fitParamParts(parts: Chip[], budget: number) {
  const gap = cellWidth(PARAM_SEPARATOR);
  const widths = parts.map(part => cellWidth(part.label));
  let excess = widths.reduce((sum, width) => sum + width, 0) + gap * (parts.length - 1) - budget;
  while (excess > 0) {
    let longest = -1;
    for (let i = 0; i < widths.length; i++) {
      if (parts[i].command !== "permission" && widths[i] > (longest < 0 ? 12 : widths[longest])) longest = i;
    }
    if (longest < 0) return fitChips(parts, budget, gap);
    const reduction = Math.min(excess, widths[longest] - 12);
    widths[longest] -= reduction;
    excess -= reduction;
  }
  return parts.map((part, i) => cellWidth(part.label) <= widths[i] ? part : {
    ...part, label: truncateCells(part.label, widths[i]), full: part.label,
  });
}

export function resolveLaunchpadLayout(columns: number, rows: number, params: boolean, notice = false, minimal = false) {
  // Three card rows, one footer row with its gap, and optional parameters.
  // The wordmark has a top margin and at least one row before the card.
  const base = 5 + Number(params);
  // Notices take over the tip slot, even on short screens. Keep a row for
  // the notice before choosing the title so it can never cover the editor.
  const available = rows - base - Number(notice);
  const hero = !minimal && available >= 3;
  const big = hero && columns >= splashWordmark.columns && available >= splashWordmark.rows + 2;
  const title = hero ? (big ? splashWordmark.rows : 1) + 2 : 0;
  const spare = rows - base - title;
  const roomy = spare >= 5 + Number(params) || (!params && !notice && spare === 2);
  const showActions = spare >= (notice ? 3 : 1);
  return {
    big, hero, showActions, showTip: notice || spare >= 3,
    heroGap: roomy ? 2 : 1, actionGap: showActions && params && spare >= (spare >= 3 ? 4 : 2) ? 1 : 0,
    tipGap: roomy ? 2 : spare < 2 ? 0 : 1,
    footerGap: notice && rows <= base ? 0 : 1,
  };
}
