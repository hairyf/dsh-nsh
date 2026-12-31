import type { ExtensionContext } from "@dsh-nsh/extensions";
import { readAloudAdapter, voiceInputAdapter } from "./app/index";
import { readAloudActions, voiceInputActions } from "./app/actions";
import { readAloudMeta, voiceInputMeta } from "./meta";
import { speechTerminal } from "./tui/terminal";
import { speech } from "./shared/speech-state";
import { inputService, stopVoice } from "./shared/voice";

export const policy = "required";
export const inject = {};

export function apply(ctx: ExtensionContext) {
  ctx.on("message/before-send", stopVoice);
  ctx.on("dispose", stopVoice);
  ctx.inject({ plugins: [readAloudMeta] }, (child) => {
    const { canPlay } = speech(child.store);
    child.provide("speech", { canPlay, stop: stopVoice });
    child.app.register(readAloudAdapter);
    child.actions.register(readAloudActions);
  });
  ctx.inject({ plugins: [voiceInputMeta] }, (child) => {
    child.provide("speechInput", inputService(child.store));
    child.app.register(voiceInputAdapter);
    child.actions.register(voiceInputActions);
    child.terminal.register(speechTerminal);
  });
}
