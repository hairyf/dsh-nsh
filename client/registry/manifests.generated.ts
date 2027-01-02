import { metadata as rewind } from "../../plugins/builtin/rewind/meta";
import { metadata as cuaAnimations } from "../../plugins/builtin/cua-animations/meta";
import { metadata as sidechat } from "../../plugins/builtin/sidechat/meta";
import { metadata as forge } from "../../plugins/builtin/forge/meta";
import { metadata as team } from "../../plugins/builtin/team/meta";
import { metadata as speech } from "../../plugins/builtin/speech/meta";
import { metadata as bot } from "../../plugins/builtin/bot/meta";
import { metadata as supermesh } from "../../plugins/builtin/supermesh/meta";
import { metadata as kernel } from "../../plugins/builtin/kernel/meta";
import { metadata as connectors } from "../../plugins/builtin/connectors/meta";
import { metadata as execHost } from "../../plugins/builtin/exec-host/meta";
import { metadata as timeline } from "../../plugins/builtin/timeline/meta";
export const manifests = [
  rewind,
  cuaAnimations,
  sidechat,
  forge,
  team,
  speech,
  bot,
  supermesh,
  kernel,
  connectors,
  execHost,
  timeline,
] as const;
