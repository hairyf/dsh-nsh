import type { BillingGroup } from "@dsh-nsh/extensions";
import type { ModelCatalogEntry } from "../../shared/domain-types";
import type { Tone } from "../../components/gallery-ui";

export type ModelChip = { text: string; tone: Tone };
const ratio = /(?<![\w.-])(\d+(?:\.\d+)?)\s*[x×](?![a-z\d]|\s+\d)/i;

// dsh-unified-model accepts both explicit billingGroup offers and older
// catalogs with labels such as 'Model @ [tag] channel' or a caption.
export function modelLabel(
  model: ModelCatalogEntry,
  provider: string,
  lang: string,
  offer?: BillingGroup,
) {
  const name = model.label || model.id;
  const split = name.lastIndexOf(" @ ");
  const label = split > 0 ? name.slice(0, split).trim() : name;
  const billing = offer ?? model.billingGroup;
  const description = model.description ?? "";
  let group = billing?.group ?? (split > 0 ? name.slice(split + 3) : "");
  const tags = new Set<string>();
  function stripTags(value: string) {
    let rest = value.trim();
    while (rest.startsWith("[")) {
      const end = rest.indexOf("]");
      if (end < 2) break;
      tags.add(rest.slice(1, end).trim());
      rest = rest.slice(end + 1).trimStart();
    }
    return rest;
  }
  group = stripTags(group);
  if (!billing && group && group.toLowerCase() === provider.toLowerCase()) {
    const parts = description
      .split(/\s*[·•]\s*/)
      .filter(
        (part) => part && !ratio.test(part) && !/^(上下文|context)\s*[:：]?\s*\d/i.test(part),
      );
    group = stripTags(parts.pop() ?? "");
    for (const tag of parts) tags.add(tag);
  }
  const chips: ModelChip[] = [...tags].map((text) => ({ text, tone: "info" }));
  const text = model.badge?.text;
  const badge =
    typeof text === "string" ? text : text?.[lang] || text?.[lang.split("-")[0]] || text?.en;
  if (typeof badge === "string" && badge && !ratio.test(badge)) {
    const tone = model.badge?.tone;
    chips.push({
      text: badge,
      tone:
        tone === "success"
          ? "up"
          : tone === "warning"
            ? "warn"
            : tone === "info"
              ? "info"
              : "neutral",
    });
  }
  // A folded catalog caption describes the first offer only.
  const raw = billing
    ? String(billing.ratio ?? "").match(/^\s*(\d+(?:\.\d+)?)\s*[x×]?\s*$/i)?.[1]
    : (description.match(ratio)?.[1] ??
      (typeof badge === "string" ? badge.match(ratio)?.[1] : undefined));
  if (raw && Number.isFinite(Number(raw))) {
    const value = Number(raw);
    chips.push({
      text: String(value) + "x",
      tone: value < 1 ? "up" : value > 1 ? "warn" : "neutral",
    });
  }
  if (!billing && !chips.length && !description) return { label: name, group: "", chips };
  return { label, group, chips };
}
