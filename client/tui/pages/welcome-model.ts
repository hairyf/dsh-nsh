import { cellWidth, truncateCells } from "../utils/cells.ts";
import { localized } from "../utils/locale.ts";
import { splashWordmark } from "./launchpad-fonts.ts";

// The list owns scrolling, so base the ladder on its viewport, not on how
// many rows the current conversation has already filled.
export function resolveWelcomeLayout(columns: number, rows: number) {
  const big = columns >= splashWordmark.columns && rows >= splashWordmark.rows + 2;
  const titleRows = big ? splashWordmark.rows : 1;
  const textColumns = Math.max(1, columns);
  // Version, model, directory, tip and /tips each have their own row. Drop
  // decorative margins before hiding useful information in short viewports.
  const details = rows >= titleRows + 5;
  const body = titleRows + (details ? 5 : 0);
  const margin = rows >= body + 2 ? 1 : 0;
  return { big, textColumns, details, margin, height: body + 2 * margin };
}

export function welcomeInfo(columns: number, lang: string, model: string, effort: string, cwd: string, tip: string) {
  const suffix = effort ? `${model ? " · " : ""}${effort.charAt(0).toUpperCase() + effort.slice(1)} effort` : "";
  const prefix = localized(lang, "Tip: ", "提示：");
  const more = localized(lang, "/tips more tips", "/tips 更多技巧");
  const budget = columns - cellWidth(prefix);
  const name = truncateCells(model, columns);
  return {
    name, effort: truncateCells(suffix, columns - cellWidth(name)),
    cwd: truncateCells(cwd.replace(/[\r\n\t]+/g, " "), columns),
    prefix: truncateCells(prefix, columns), tip: truncateCells(tip, budget), more: truncateCells(more, columns),
  };
}
