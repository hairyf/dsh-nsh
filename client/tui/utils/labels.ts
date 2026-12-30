import type { ModelCatalogEntry, WorkspaceRecord } from "../../shared/contracts/models";
import { localized } from "./locale.ts";

export function workspaceTitle(name: string, lang: string) {
  return name === "default-workspace" ? localized(lang, "Default Workspace", "默认工作区") : name;
}

function normalize(path: string) {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:\//.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function workspacePathLabel(
  path: string,
  workspaces: Pick<WorkspaceRecord, "path" | "name">[],
  lang: string,
  compact = false,
) {
  const normalized = normalize(path);
  const leaf = path.split(/[\\/]/).filter(Boolean).pop();
  const match = workspaces.find((ws) => normalize(ws.path) === normalized);
  // The built-in title can be renamed without moving its directory.
  if (match?.name === "default-workspace" || (match && leaf === "default-workspace")) {
    return workspaceTitle(match.name, lang);
  }
  if (!match && /(?:^|\/)deepseek-harness\/default-workspace$/.test(normalized)) {
    return workspaceTitle("default-workspace", lang);
  }
  return compact && leaf ? leaf : path;
}

function title(id: string) {
  return id.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function modelTitle(id: string, model?: Pick<ModelCatalogEntry, "label" | "provider">) {
  if (!id) return "";
  const label = model?.label.trim() ?? "";
  // Catalog labels carry the channel after the model. The adapter's own
  // provider (for example magpie) is not necessarily the displayed channel.
  const divider = label.lastIndexOf(" · ");
  if (divider > 0) return label.slice(divider + 3) + " / " + label.slice(0, divider);
  const parts = id.split("/").filter(Boolean);
  const name = label && label !== id ? label : title(parts.at(-1) || id);
  const channel = parts.at(-2) ?? model?.provider;
  return channel ? title(channel) + " / " + name : name;
}
