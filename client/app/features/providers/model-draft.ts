import type { ProviderModel } from "../../../shared/providers";

export function parseCapacity(text: string) {
  if (!text.trim()) return undefined;
  const match = /^(\d+(?:\.\d+)?)([km])?$/i.exec(text.trim());
  if (!match) return NaN;
  const unit = match[2]?.toLowerCase();
  const count = Number(match[1]) * (unit === "m" ? 1e6 : unit === "k" ? 1e3 : 1);
  const rounded = Math.round(count);
  return Math.abs(count - rounded) < 1e-6 ? rounded : count;
}

export function formatCapacity(count?: number) {
  if (typeof count !== "number") return "";
  if (count > 0 && count % 1e6 === 0) return `${count / 1e6}M`;
  if (count > 0 && count % 1e3 === 0) return `${count / 1e3}K`;
  return String(count);
}

export function modelErrors(model: ProviderModel, ids: string[]) {
  const id = typeof model.id === "string" ? model.id.trim() : "";
  const invalid = (n?: number) => n !== undefined && (!Number.isInteger(n) || n <= 0);
  return {
    id: !id ? "required" : ids.some((other) => other.trim() === id) ? "duplicate" : undefined,
    name: model.name !== undefined && (typeof model.name !== "string" || !model.name.length),
    contextWindow: invalid(model.contextWindow),
    maxTokens: invalid(model.maxTokens),
  };
}

export function withInputs(model: ProviderModel, native: boolean, inputs: string[]) {
  const next: ProviderModel = { ...model, [native ? "inputModalities" : "input"]: inputs };
  if (native && !inputs.includes("image")) {
    delete next.imagePixelBudget;
    delete next.imageTargetBytes;
  }
  return next;
}

export type Entry = [string, string | null];
export const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
export const geminiLevels = levels.slice(1, -1);
export const defaultWire = (level: string) => (level === "off" ? null : level);
export const validWire = ([level, wire]: Entry) =>
  typeof wire === "string" ? wire.length > 0 : level === "off" && wire === null;

export function reasoningError(entries: Entry[], fixed: boolean) {
  if (fixed && entries.some(([level, wire]) => !geminiLevels.includes(level) || wire !== level))
    return "fixed";
  if (!entries.every(validWire)) return "value";
  if (!entries.some(([level]) => level !== "off")) return "missing";
}

export function nextLevel(choices: string[], used: string[]) {
  const highest = Math.max(-1, ...used.map((level) => choices.indexOf(level)));
  return choices[highest + 1] ?? choices.find((level) => !used.includes(level));
}

export function changeLevel([from, wire]: Entry, to: string, fixed: boolean): Entry {
  const carry =
    !fixed && typeof wire === "string" && wire && wire !== from && from !== "off" && to !== "off";
  return [to, carry ? wire : defaultWire(to)];
}
