import { metadata as rewindMetadata } from "../../plugins/builtin/rewind/meta";
import type { ExtensionContext } from "@dsh-nsh/extensions";
import { rewindCommand } from "../../plugins/builtin/rewind/shared/command";
import { RewindPicker } from "../../plugins/builtin/rewind/tui/picker";
import { metadata as sidechatMetadata } from "../../plugins/builtin/sidechat/meta";
import { sidechatCommand } from "../../plugins/builtin/sidechat/meta";
import { sidechatTuiPlugin } from "../../plugins/builtin/sidechat/tui";
import { metadata as teamMetadata } from "../../plugins/builtin/team/meta";
import { platform } from "nsh";
import { controller } from "../../plugins/builtin/team/shared/controller";
import { TeamSection, teamOverlay } from "../../plugins/builtin/team/tui";
import { team } from "../../plugins/builtin/team/meta";
import { metadata as speechMetadata } from "../../plugins/builtin/speech/meta";
import { readAloudMeta, voiceInputMeta } from "../../plugins/builtin/speech/meta";
import { speechTerminal } from "../../plugins/builtin/speech/tui/terminal";
import { speech } from "../../plugins/builtin/speech/shared/speech-state";
import { inputService, stopVoice } from "../../plugins/builtin/speech/shared/voice";
import { metadata as supermeshMetadata } from "../../plugins/builtin/supermesh/meta";
import { supermeshMeta } from "../../plugins/builtin/supermesh/meta";
import { supermeshTuiPlugin } from "../../plugins/builtin/supermesh/tui";
import { metadata as kernelMetadata } from "../../plugins/builtin/kernel/meta";
import { apply as applyKernel } from "../../plugins/builtin/kernel/shared/apply";
import { metadata as connectorsMetadata } from "../../plugins/builtin/connectors/meta";
import { connectorsMeta } from "../../plugins/builtin/connectors/meta";
import { connectorsTuiPlugin } from "../../plugins/builtin/connectors/tui";
import { metadata as timelineMetadata } from "../../plugins/builtin/timeline/meta";
import { timelineMeta } from "../../plugins/builtin/timeline/meta";
import { TimelineFooter, timelineTuiPlugin } from "../../plugins/builtin/timeline/tui";
namespace rewindBuiltin {
  export const policy = "required";
  export const inject = {};
  export function apply(ctx: ExtensionContext) {
    ctx.terminal.overlay(`plugin:${rewindCommand.name}`, RewindPicker);
  }
}
namespace sidechatBuiltin {
  export const policy = "managed";
  export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-sidechat"] };
  export function apply(ctx: ExtensionContext) {
    ctx.commands.register(sidechatCommand);
    ctx.tui.register(sidechatTuiPlugin);
  }
}
namespace teamBuiltin {
  export const policy = "managed";
  export const inject = { plugins: [team.packageName] };
  export function apply(ctx: ExtensionContext) {
    const state = controller(ctx);
    const bind = () => ({ state });
    ctx.commands.register({
      name: "team",
      meta: team,
      usage: "[status|on|off]",
      run: state.command,
    });
    if (platform.idiom === "terminal") {
      ctx.tui.register(teamOverlay(state));
      ctx.slots.register(
        {
          name: "conversation.session.panel.section",
          id: "shared-tasks",
          order: 250,
          inject: bind,
        },
        TeamSection,
      );
    } else {
    }
  }
}
namespace speechBuiltin {
  export const policy = "required";
  export const inject = {};
  export function apply(ctx: ExtensionContext) {
    ctx.on("message/before-send", stopVoice);
    ctx.on("dispose", stopVoice);
    ctx.inject({ plugins: [readAloudMeta] }, (child) => {
      const { canPlay } = speech(child.store);
      child.provide("speech", { canPlay, stop: stopVoice });
    });
    ctx.inject({ plugins: [voiceInputMeta] }, (child) => {
      child.provide("speechInput", inputService(child.store));
      child.terminal.register(speechTerminal);
    });
  }
}
namespace supermeshBuiltin {
  export const policy = "managed";
  export const inject = { plugins: ["dsh-supermesh"] };
  export function apply(ctx: ExtensionContext) {
    ctx.commands.register({ name: supermeshMeta.id, meta: supermeshMeta });
    ctx.tui.register(supermeshTuiPlugin);
  }
}
namespace kernelBuiltin {
  export const policy = "managed";
  export const inject = { plugins: ["dsh-third-kernel"] };
  export function apply(ctx: ExtensionContext) {
    applyKernel(ctx);
  }
}
namespace connectorsBuiltin {
  export const policy = "managed";
  export const inject = { plugins: ["@deepseek-ai/dsh-client-ui-connectors"] };
  export function apply(ctx: ExtensionContext) {
    ctx.commands.register({ name: "mcp", meta: connectorsMeta });
    ctx.tui.register(connectorsTuiPlugin);
  }
}
namespace timelineBuiltin {
  export const policy = "managed";
  export const inject = { plugins: [timelineMeta.packageName] };
  export function apply(ctx: ExtensionContext) {
    if (platform.idiom === "terminal") {
      ctx.tui.register(timelineTuiPlugin);
      ctx.commands.register({ name: "timeline", aliases: ["task-timeline"], meta: timelineMeta });
      ctx.slots.register({ name: "conversation.input.dock", id: "timeline" }, TimelineFooter);
    } else {
    }
  }
}
export const entries = [
  { metadata: rewindMetadata, ...rewindBuiltin },
  { metadata: sidechatMetadata, ...sidechatBuiltin },
  { metadata: teamMetadata, ...teamBuiltin },
  { metadata: speechMetadata, ...speechBuiltin },
  { metadata: supermeshMetadata, ...supermeshBuiltin },
  { metadata: kernelMetadata, ...kernelBuiltin },
  { metadata: connectorsMetadata, ...connectorsBuiltin },
  { metadata: timelineMetadata, ...timelineBuiltin },
] as const;
