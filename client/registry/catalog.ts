import { pluginCatalog } from "../shared/plugin-catalog";
import { manifests } from "./manifests.generated";
import type { BuiltinManifest } from "../inject/builtin-types";

const builtins: readonly BuiltinManifest[] = manifests;
const metadata = builtins.flatMap((entry) => entry.packages);
export const auxiliaryModelOwners = metadata.filter((meta) => meta.auxiliaryModels);
export const modelOwners = metadata.filter((meta) => meta.modelProviderPrefixes?.length);
export const officialAdapters = new Set(
  builtins
    .filter((entry) => entry.official)
    .flatMap((entry) => entry.packages.map((meta) => meta.packageName)),
);
export const desktopCommands = new Set(builtins.flatMap((entry) => entry.desktopCommands ?? []));
export const adapterOrder = metadata.map((meta) => meta.packageName);
export const catalog = pluginCatalog(metadata);

export const defaultPinnedWorkspaces = new Set(
  metadata.flatMap((meta) => meta.defaultPinnedWorkspaces ?? []),
);
export function isAdapterDefaultWorkspace(path: string) {
  return metadata.some(
    (meta) => meta.defaultWorkspaceSuffix && path.endsWith(meta.defaultWorkspaceSuffix),
  );
}

export function isModeWorkspace(path: string) {
  return metadata.some(
    (meta) => meta.modeWorkspaceSuffix && path.endsWith(meta.modeWorkspaceSuffix),
  );
}
