import type { BillingGroup } from "@dsh-nsh/extensions";
import type { ModelCatalogEntry } from "../../shared/domain-types";
import type { Tone } from "../../components/gallery-ui";

export type ModelChip = { text: string; tone: Tone; kind: "tag" | "rate" | "badge" };

function tagTone(text: string): Tone {
  if (/低价|优惠|特惠|免费|活动|折扣|promo|free|discount/i.test(text)) return "up";
  if (/备用|限时|测试|实验|beta|fallback|preview/i.test(text)) return "warn";
  if (/满血|专用|企业|高级|premium|\bpro\b/i.test(text)) return "accent";
  if (/官方|官key|自部署|自建|official|hosted/i.test(text)) return "info";
  return "neutral";
}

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
  const chips: ModelChip[] = [...tags].map((text) => ({ text, tone: tagTone(text), kind: "tag" }));
  const text = model.badge?.text;
  const badge =
    typeof text === "string" ? text : text?.[lang] || text?.[lang.split("-")[0]] || text?.en;
  if (typeof badge === "string" && badge && !ratio.test(badge)) {
    const tone = model.badge?.tone;
    chips.push({
      kind: "badge",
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
      kind: "rate",
      text: String(value) + "x",
      tone: value < 1 ? "up" : value > 1 ? "warn" : "neutral",
    });
  }
  if (!billing && !chips.length && !description) return { label: name, group: "", chips };
  return { label, group, chips };
}
