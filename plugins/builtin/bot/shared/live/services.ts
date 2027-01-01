import { signal, type Signal } from "nsh";
import type {
  DshStore,
  ExtensionContext,
  ProviderService,
  SpeechInputService,
  Services,
} from "@dsh-nsh/extensions";

export type InputService = SpeechInputService;
type LiveServices = Partial<Pick<Services, "providers" | "speechInput" | "speech">>;
const bindings = new WeakMap<object, Signal<LiveServices>>();
function services(store: DshStore) {
  const owner = store.management ?? store;
  let current = bindings.get(owner);
  if (!current) bindings.set(owner, (current = signal<LiveServices>({})));
  return current;
}

export function bindLiveServices(ctx: ExtensionContext) {
  const current = services(ctx.store);
  for (const name of ["providers", "speechInput", "speech"] as const) {
    ctx.inject([name], (child) => {
      const service = child[name];
      current.update((value) => ({ ...value, [name]: service }));
      return () =>
        current.update((value) =>
          value[name] === service ? { ...value, [name]: undefined } : value,
        );
    });
  }
}

export function providerDestination(
  store: DshStore,
  id: string,
): ReturnType<ProviderService["destination"]> {
  return services(store)().providers?.destination(id) ?? `provider:${id}`;
}

export function liveInput(store: DshStore) {
  return services(store)().speechInput;
}

export function stopSpeech(store: DshStore) {
  const { speechInput, speech } = services(store)();
  (speechInput ?? speech)?.stop?.();
}
