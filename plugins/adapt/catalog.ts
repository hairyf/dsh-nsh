import { pluginCatalog } from "../../client/shared/plugin-catalog";
import { dsBotMeta } from "./ds-bot/meta";
import { sidechatMeta } from "./sidechat/meta";
import { readAloudMeta, voiceInputMeta } from "./speech/meta";
import { supermeshMeta } from "./supermesh/meta";
import { thirdKernelMeta } from "./third-kernel/meta";

// UI-free: both hosts can present adapters even when only one mounts their views.
export const catalog = pluginCatalog([
  sidechatMeta,
  supermeshMeta,
  dsBotMeta,
  thirdKernelMeta,
  readAloudMeta,
  voiceInputMeta,
]);
