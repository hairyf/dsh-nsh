import { SLASH_COMMANDS, type CommandContribution, type SlashCommand } from "./commands/catalog";
import { isChinese } from "./i18n-catalog";

export { SLASH_COMMANDS };
export type { CommandContribution, CommandSource, SlashCommand } from "./commands/catalog";

export function skillCommands(skills: readonly { name: string; description: string; modelInvocable?: boolean }[]): CommandContribution[] {
  return skills.filter(skill => skill.modelInvocable !== false).map(({ name, description }) => ({
    name, description, source: "skill", usage: "[prompt]",
  }));
}

function keys(command: SlashCommand): string[] {
  return [command.name, command.label, ...(command.aliases ?? [])].map(key => key.toLowerCase());
}

// No process-wide registry: changing workspace/host must drop its contributions.
function catalog(extra: readonly CommandContribution[]): readonly SlashCommand[] {
  if (!extra.length) return SLASH_COMMANDS;
  const result = [...SLASH_COMMANDS];
  const seen = new Set(result.flatMap(keys));
  for (const source of ["host", "plugin", "skill"] as const) {
    for (const item of extra) {
      if ((item.source ?? "plugin") !== source) continue;
      const name = item.name.trim().replace(/^\//, "");
      if (!name || /\s/.test(name) || seen.has(name.toLowerCase())) continue;
      const row: SlashCommand = {
        ...item, name, source, label: item.label || name, group: item.group ?? source,
        descriptionEn: item.descriptionEn ?? item.description,
        descriptionZh: item.descriptionZh ?? item.description,
      };
      result.push(row);
      for (const key of keys(row)) seen.add(key);
    }
  }
  return result;
}

function token(query: string): string {
  return query.trim().replace(/^\//, "").toLowerCase();
}

/** Resolve only an exact command token. Search results are never execution targets by default. */
export function resolveSlashCommand(name: string, extra: readonly CommandContribution[] = []): SlashCommand | undefined {
  const query = token(name);
  return query ? catalog(extra).find(row => keys(row).includes(query)) : undefined;
}

function score(row: SlashCommand, query: string): number {
  if (!query) return 0;
  const [name, label, ...aliases] = keys(row);
  if (name === query || aliases.includes(query) || label === query) return 0;
  if (name.startsWith(query) || aliases.some(key => key.startsWith(query))) return 1;
  if (label.startsWith(query)) return 2;
  if (name.includes(query) || label.includes(query) || aliases.some(key => key.includes(query))) return 3;
  let cursor = 0;
  for (const ch of name) if (ch === query[cursor]) cursor++;
  return cursor === query.length ? 4 : -1;
}

/** Accept either a composer draft beginning with `/` or a bare palette filter. */
export function searchSlashCommands(query: string, lang = "zh-CN", extra: readonly CommandContribution[] = []): SlashCommand[] {
  const needle = token(query);
  const zh = isChinese(lang);
  return catalog(extra)
    .map(row => ({ row, rank: score(row, needle) }))
    .filter(item => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => ({
      ...row,
      label: !zh && row.source === "local" ? row.name : row.label,
      description: zh ? row.descriptionZh : row.descriptionEn,
    }));
}

export const matchSlashCommands = searchSlashCommands;
