import { metadata as rewindMeta } from "../../plugins/builtin/rewind/meta";
import * as rewind from "../../plugins/builtin/rewind/apply";
import { metadata as cuaAnimationsMeta } from "../../plugins/builtin/cua-animations/meta";
import * as cuaAnimations from "../../plugins/builtin/cua-animations/apply";
import { metadata as sidechatMeta } from "../../plugins/builtin/sidechat/meta";
import * as sidechat from "../../plugins/builtin/sidechat/apply";
import { metadata as forgeMeta } from "../../plugins/builtin/forge/meta";
import * as forge from "../../plugins/builtin/forge/apply";
import { metadata as teamMeta } from "../../plugins/builtin/team/meta";
import * as team from "../../plugins/builtin/team/apply";
import { metadata as speechMeta } from "../../plugins/builtin/speech/meta";
import * as speech from "../../plugins/builtin/speech/apply";
import { metadata as botMeta } from "../../plugins/builtin/bot/meta";
import * as bot from "../../plugins/builtin/bot/apply";
import { metadata as supermeshMeta } from "../../plugins/builtin/supermesh/meta";
import * as supermesh from "../../plugins/builtin/supermesh/apply";
import { metadata as kernelMeta } from "../../plugins/builtin/kernel/meta";
import * as kernel from "../../plugins/builtin/kernel/apply";
import { metadata as connectorsMeta } from "../../plugins/builtin/connectors/meta";
import * as connectors from "../../plugins/builtin/connectors/apply";
import { metadata as execHostMeta } from "../../plugins/builtin/exec-host/meta";
import * as execHost from "../../plugins/builtin/exec-host/apply";
import { metadata as timelineMeta } from "../../plugins/builtin/timeline/meta";
import * as timeline from "../../plugins/builtin/timeline/apply";
export const entries = [
  { metadata: rewindMeta, ...rewind },
  { metadata: cuaAnimationsMeta, ...cuaAnimations },
  { metadata: sidechatMeta, ...sidechat },
  { metadata: forgeMeta, ...forge },
  { metadata: teamMeta, ...team },
  { metadata: speechMeta, ...speech },
  { metadata: botMeta, ...bot },
  { metadata: supermeshMeta, ...supermesh },
  { metadata: kernelMeta, ...kernel },
  { metadata: connectorsMeta, ...connectors },
  { metadata: execHostMeta, ...execHost },
  { metadata: timelineMeta, ...timeline },
] as const;
