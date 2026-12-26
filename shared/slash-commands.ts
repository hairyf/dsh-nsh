import {
  GROUP_LABELS,
  GROUP_ORDER,
  PSTACK_SKILL_DESCRIPTIONS,
  PSTACK_SKILL_GROUPS,
  SLASH_COMMANDS,
  type CommandContribution,
  type SlashCommand,
} from "./commands/catalog";
import type { HostCommandEntry } from "./contracts/models";
import { isChinese } from "./i18n-catalog";

export { GROUP_LABELS, GROUP_ORDER, SLASH_COMMANDS };
export type { CommandContribution, CommandSource, SlashCommand } from "./commands/catalog";

export interface SlashCommandGroup {
  id: string;
  label: string;
  items: SlashCommand[];
}

export function groupLabel(group: string, lang = "zh-CN"): string {
  const entry = GROUP_LABELS[group];
  if (!entry) return group;
  return isChinese(lang) ? entry.zh : entry.en;
}

/**
 * Convert DSH `skills/list` entries into slash command contributions.
 * Do NOT filter by `modelInvocable`: `skills/list` already returns all
 * user-invocable skills, and workflow skills like `/architect` or `/bro`
 * deliberately set `disable-model-invocation: true` (`modelInvocable: false`).
 */
export function skillCommands(
  skills: readonly { name: string; description: string; modelInvocable?: boolean; whenToUse?: string | null }[],
  lang = "zh-CN",
): CommandContribution[] {
  const zh = isChinese(lang);
  return skills
    .filter(skill => !!skill.name?.trim())
    .map((skill) => {
      const name = skill.name.trim().replace(/^\//, "");
      const group = PSTACK_SKILL_GROUPS[name] ?? "skill";
      const localized = PSTACK_SKILL_DESCRIPTIONS[name];
      const descriptionZh = localized?.zh ?? skill.description;
      const descriptionEn = localized?.en ?? skill.description;
      return {
        name,
        group,
        groupLabel: groupLabel(group, lang),
        description: zh ? descriptionZh : descriptionEn,
        descriptionZh,
        descriptionEn,
        source: "skill" as const,
        usage: "[prompt]",
      };
    });
}

export function hostCommands(
  commands: readonly HostCommandEntry[],
  lang = "zh-CN",
): CommandContribution[] {
  return commands
    .filter(cmd => !!cmd.name?.trim())
    .map((cmd) => ({
      name: cmd.name.trim().replace(/^\//, ""),
      group: "host",
      groupLabel: groupLabel("host", lang),
      description: cmd.description,
      descriptionZh: cmd.description,
      descriptionEn: cmd.description,
      definitionId: cmd.definitionId ?? undefined,
      source: "host" as const,
      usage: cmd.inputHint ?? undefined,
    }));
}

export function allSlashContributions(
  host: readonly HostCommandEntry[],
  skills: readonly { name: string; description: string; modelInvocable?: boolean; whenToUse?: string | null }[],
  lang = "zh-CN",
): CommandContribution[] {
  return [...hostCommands(host, lang), ...skillCommands(skills, lang)];
}

function keys(command: SlashCommand): string[] {
  return [command.name, command.label, ...(command.aliases ?? [])].map(key => key.toLowerCase());
}

// No process-wide registry: changing workspace/host/agent must drop its contributions.
function catalog(extra: readonly CommandContribution[]): readonly SlashCommand[] {
  if (!extra.length) return SLASH_COMMANDS;
  const result = [...SLASH_COMMANDS];
  const seen = new Set(result.flatMap(keys));
  const indexByKey = new Map<string, number>();
  result.forEach((row, idx) => {
    for (const k of keys(row)) indexByKey.set(k, idx);
  });

  for (const source of ["host", "plugin", "skill"] as const) {
    for (const item of extra) {
      if ((item.source ?? "plugin") !== source) continue;
      const name = item.name.trim().replace(/^\//, "");
      if (!name || /\s/.test(name)) continue;
      const lower = name.toLowerCase();
      if (seen.has(lower)) {
        // Enrich local command metadata if host provides a usage hint or definitionId.
        const existingIdx = indexByKey.get(lower);
        if (source === "host" && existingIdx !== undefined) {
          const existing = result[existingIdx];
          if (existing.source === "local") {
            result[existingIdx] = {
              ...existing,
              usage: existing.usage ?? item.usage,
              definitionId: existing.definitionId ?? item.definitionId,
            };
          }
        }
        continue;
      }
      const row: SlashCommand = {
        ...item,
        name,
        source,
        label: item.label || name,
        group: item.group ?? source,
        descriptionEn: item.descriptionEn ?? item.description,
        descriptionZh: item.descriptionZh ?? item.description,
      };
      const idx = result.length;
      result.push(row);
      for (const key of keys(row)) {
        seen.add(key);
        indexByKey.set(key, idx);
      }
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

function score(row: SlashCommand, query: string, lang: string): number {
  if (!query) return 0;
  const [name, label, ...aliases] = keys(row);
  if (name === query || aliases.includes(query) || label === query) return 0;
  if (name.startsWith(query) || aliases.some(key => key.startsWith(query))) return 1;
  if (label.startsWith(query)) return 2;
  const desc = (isChinese(lang) ? row.descriptionZh : row.descriptionEn).toLowerCase();
  const groupText = (row.groupLabel ?? groupLabel(row.group, lang)).toLowerCase();
  if (name.includes(query) || label.includes(query) || aliases.some(key => key.includes(query))) return 3;
  if (groupText.includes(query) || desc.includes(query)) return 4;
  let cursor = 0;
  for (const ch of name) if (ch === query[cursor]) cursor++;
  return cursor === query.length ? 5 : -1;
}

const groupRank = (id: string) => {
  const idx = GROUP_ORDER.indexOf(id);
  return idx >= 0 ? idx : GROUP_ORDER.length;
};

/** Accept either a composer draft beginning with `/` or a bare palette filter. */
export function searchSlashCommands(query: string, lang = "zh-CN", extra: readonly CommandContribution[] = []): SlashCommand[] {
  const needle = token(query);
  const zh = isChinese(lang);
  return catalog(extra)
    .map(row => ({ row, rank: score(row, needle, lang) }))
    .filter(item => item.rank >= 0)
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      const gDiff = groupRank(a.row.group) - groupRank(b.row.group);
      if (gDiff !== 0) return gDiff;
      if (a.row.source === "skill" && b.row.source === "skill") {
        return a.row.name.localeCompare(b.row.name);
      }
      return 0;
    })
    .map(({ row }) => ({
      ...row,
      groupLabel: row.groupLabel ?? groupLabel(row.group, lang),
      label: !zh && row.source === "local" ? row.name : row.label,
      description: zh ? row.descriptionZh : row.descriptionEn,
    }));
}

/** Group already-ranked/filtered slash commands into ordered sections for the popup UI. */
export function groupSlashCommands(items: readonly SlashCommand[], lang = "zh-CN"): SlashCommandGroup[] {
  const map = new Map<string, SlashCommandGroup>();
  for (const item of items) {
    let bucket = map.get(item.group);
    if (!bucket) {
      bucket = {
        id: item.group,
        label: item.groupLabel ?? groupLabel(item.group, lang),
        items: [],
      };
      map.set(item.group, bucket);
    }
    bucket.items.push(item);
  }
  return [...map.values()].sort((a, b) => groupRank(a.id) - groupRank(b.id));
}

export const matchSlashCommands = searchSlashCommands;
