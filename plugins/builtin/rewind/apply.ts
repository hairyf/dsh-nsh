import type { ExtensionContext } from "../../../client/inject/extension-context";
import { rewindActions } from "./app/action";
import { rewindCommand } from "./shared/command";
import { RewindPicker } from "./tui/picker";

export const policy = "required";
export const inject = {};

export function apply(ctx: ExtensionContext) {
  ctx.actions.register(rewindActions);
  ctx.terminal.overlay(rewindCommand.name, RewindPicker);
}
