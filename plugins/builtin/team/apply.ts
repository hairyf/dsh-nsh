import { platform } from "nsh";
import type { ExtensionContext } from "../../../client/inject/extension-context";
import {
  TeamBadge,
  TeamBoard,
  TeamCommand,
  TeamConfirmation,
  TeamOption,
  TeamPane,
  TeamTaskDetails,
} from "./app";
import { controller } from "./shared/controller";
import { TeamSection, teamOverlay } from "./tui";
import { team } from "./meta";

export const policy = "managed";
export const inject = { plugins: [team.packageName] };

export function apply(ctx: ExtensionContext) {
  const state = controller(ctx);
  const bind = () => ({ state });
  ctx.commands.register({ name: "team", meta: team, usage: "[status|on|off]", run: state.command });
  if (platform.idiom === "terminal") {
    ctx.tui.register(teamOverlay(state));
    ctx.slots.register(
      { name: "conversation.session.panel.section", id: "shared-tasks", order: 250, inject: bind },
      TeamSection,
    );
  } else {
    ctx.slots.register({ name: "conversation.input.model.teamIcon", inject: bind }, TeamBadge);
    ctx.slots.register(
      { name: "conversation.input.model.options", id: "agent-team", inject: bind },
      TeamOption,
    );
    ctx.slots.register(
      { name: "conversation.input.model.pane", key: "agent-team", inject: bind },
      TeamPane,
    );
    ctx.slots.register(
      { name: "shell.overlay", id: "agent-team.disable", inject: bind },
      TeamConfirmation,
    );
    ctx.slots.register(
      { name: "conversation.session.panel.section", id: "shared-tasks", order: 250, inject: bind },
      TeamBoard,
    );
    ctx.slots.register(
      {
        name: "conversation.session.panel.activity.item.content",
        key: "shared-tasks",
        inject: bind,
      },
      TeamTaskDetails,
    );
    ctx.slots.register(
      { name: "conversation.chat.commandview", key: "team", inject: bind },
      TeamCommand,
    );
  }
}
