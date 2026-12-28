import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import {
  headings,
  validateEntry,
  type Change,
  type ChangeType,
} from "../.github/scripts/release/notes.ts";

export const pending = "CHANGELOG/unreleased";

function change(type: unknown, en: unknown, cn: unknown, path: string): Change {
  if (typeof type !== "string" || !Object.hasOwn(headings, type))
    throw Error(`${path}: --type ${Object.keys(headings).join("|")}`);
  return { type: type as ChangeType, ...validateEntry({ zh: cn, en }, path) };
}

export function parseChange(text: string, path: string) {
  const match = /^---\n([\s\S]+?)\n---\n+## en\n+([^\n]+)\n+## cn\n+([^\n]+)\n*$/.exec(
    text.replaceAll("\r\n", "\n"),
  );
  if (!match) throw Error(`${path}: expected YAML, ## en and ## cn`);
  const meta = Bun.YAML.parse(match[1]) as Record<string, unknown>;
  if (!meta || Object.keys(meta).sort().join() !== "type") throw Error(`${path}: expected type`);
  return change(meta.type, match[2], match[3], path);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { type: { type: "string" }, en: { type: "string" }, cn: { type: "string" } },
  });
  const { type, en, zh } = change(values.type, values.en, values.cn, "changes");
  const file = `${pending}/${Date.now()}-${randomUUID().slice(0, 8)}.md`;
  mkdirSync(pending, { recursive: true });
  writeFileSync(file, `---\ntype: ${type}\n---\n\n## en\n${en}\n\n## cn\n${zh}\n`, { flag: "wx" });
  console.log(file);
}
