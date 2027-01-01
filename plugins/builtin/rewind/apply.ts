import type { ExtensionContext } from "@dsh-nsh/extensions";
import { rewindActions } from "./app/action";
import { rewindCommand } from "./shared/command";
import { RewindPicker } from "./tui/picker";

export const policy = "required";
export const inject = {};

export function apply(ctx: ExtensionContext) {
  ctx.actions.register(rewindActions);
  ctx.terminal.overlay(`plugin:${rewindCommand.name}`, RewindPicker);
}
