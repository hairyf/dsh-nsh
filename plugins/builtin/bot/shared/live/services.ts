import { registry } from "../../../../../client/inject/dynamic";
import type { ExtensionContext } from "../../../../../client/inject/extension-context";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { ProviderService } from "@dsh-nsh/extensions";
import type { inputService } from "../../../speech/shared/voice";

export type InputService = ReturnType<typeof inputService>;
const inputs = registry<InputService>();
const providers = registry<ProviderService>();
const outputs = registry<{ stop(): void }>();

export function bindLiveServices(ctx: ExtensionContext) {
  ctx.inject(["providers"], (child) => providers.add(child.providers, child.store));
  ctx.inject(["speechInput"], (child) => {
    const input = child.speechInput as InputService;
    return inputs.add(input, child.store);
  });
  ctx.inject(["speech"], (child) => {
    const output = child.speech as { stop?(): void };
    if (output.stop) return outputs.add({ stop: output.stop }, child.store);
  });
}

export function providerDestination(store: DshStore, id: string) {
  return (
    providers.entries(store).at(0)?.destination(id) ?? (("provider:" + id) as `provider:${string}`)
  );
}

export function liveInput(store: DshStore) {
  return inputs.entries(store).at(0);
}

export function stopSpeech(store: DshStore) {
  const service = liveInput(store) ?? outputs.entries(store).at(0);
  service?.stop();
}
