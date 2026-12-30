import { pluginCatalog } from "../../client/shared/plugin-catalog";
import { cuaAnimationsMeta } from "../adapt/cua-animations/meta";
import { dsBotMeta } from "../adapt/bot/meta";
import { execHostMeta } from "../adapt/exec-host/meta";
import { forgeMeta } from "../adapt/forge/meta";
import { sidechatMeta } from "../adapt/sidechat/meta";
import { readAloudMeta, voiceInputMeta } from "../adapt/speech/meta";
import { supermeshMeta } from "../adapt/supermesh/meta";
import { thirdKernelMeta } from "../adapt/kernel/meta";
import { connectorsMeta } from "../adapt/connectors/meta";

// UI-free: both hosts can present adapters even when only one mounts their views.
const official = [cuaAnimationsMeta, sidechatMeta, forgeMeta, voiceInputMeta, readAloudMeta];
const metadata = [
  ...official,
  dsBotMeta,
  supermeshMeta,
  thirdKernelMeta,
  connectorsMeta,
  execHostMeta,
];
export const officialAdapters = new Set(
  [...official, connectorsMeta, execHostMeta].map((meta) => meta.packageName),
);
export const adapterOrder = metadata.map((meta) => meta.packageName);
export const catalog = pluginCatalog(metadata);

// Workspace registrations outlive the plugin's running process.
export const defaultPinnedWorkspaces = new Set(
  metadata.flatMap((meta) => meta.defaultPinnedWorkspaces ?? []),
);
export function isAdapterDefaultWorkspace(path: string) {
  return metadata.some(
    (meta) => meta.defaultWorkspaceSuffix && path.endsWith(meta.defaultWorkspaceSuffix),
  );
}

export function isModeWorkspace(path: string) {
  return metadata.some((meta) => meta.modeWorkspaceSuffix && path.endsWith(meta.modeWorkspaceSuffix));
}
