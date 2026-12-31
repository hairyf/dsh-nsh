import type { ExtensionContext } from "../../../client/inject/extension-context";
import { readAloudAdapter, voiceInputAdapter } from "./app/index";
import { readAloudActions, voiceInputActions } from "./app/actions";
import { readAloudMeta, voiceInputMeta } from "./meta";
import { speechTerminal } from "./tui/terminal";
import { speech } from "./shared/speech-state";

export const policy = "required";
export const inject = {};

export function apply(ctx: ExtensionContext) {
  ctx.inject({ plugins: [readAloudMeta] }, (child) => {
    const { canPlay } = speech(child.store);
    child.provide("speech", { canPlay });
    child.app.register(readAloudAdapter);
    child.actions.register(readAloudActions);
  });
  ctx.inject({ plugins: [voiceInputMeta] }, (child) => {
    child.app.register(voiceInputAdapter);
    child.actions.register(voiceInputActions);
    child.terminal.register(speechTerminal);
  });
}
