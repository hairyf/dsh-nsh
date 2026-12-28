import { pluginCatalog } from "../../client/shared/plugin-catalog";
import { cuaAnimationsMeta } from "./cua-animations/meta";
import { dsBotMeta } from "./ds-bot/meta";
import { forgeMeta } from "./forge/meta";
import { sidechatMeta } from "./sidechat/meta";
import { readAloudMeta, voiceInputMeta } from "./speech/meta";
import { supermeshMeta } from "./supermesh/meta";
import { thirdKernelMeta } from "./third-kernel/meta";

// UI-free: both hosts can present adapters even when only one mounts their views.
const official = [cuaAnimationsMeta, sidechatMeta, forgeMeta, voiceInputMeta, readAloudMeta];
const metadata = [...official, supermeshMeta, dsBotMeta, thirdKernelMeta];
export const officialAdapters = new Set(official.map((meta) => meta.packageName));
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
