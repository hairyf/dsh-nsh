import { cleanup, computed, effect, signal, untracked } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { RuntimeInstallation } from "../../shared/domain-types";

// Keep the provider form mounted while the local worker changes phases. The only
// deferred value held here is a continuation; credentials stay in the form.
export function createRuntimeSetup(store: DshStore) {
  const info = signal<RuntimeInstallation | undefined>(undefined);
  const dirty = signal(false);
  const waiting = signal(false);
  let resume: ((connected: boolean) => void) | undefined;
  let owner = "";
  const local = () =>
    !store.runtime().safeMode && !store.pairedComputers().some((c) => c.connected);
  const active = computed(() => !!info() && local() && store.deviceScope() === owner);
  const configuring = computed(() => active() && !info()?.previousVersion && !info()?.existing);
  const showing = computed(() => active() && (!configuring() || waiting()));
  function finish(connected: boolean) {
    const pending = resume;
    resume = undefined;
    waiting.set(false);
    pending?.(connected);
  }
  function reset(connected: boolean) {
    finish(connected);
    info.set(undefined);
  }
  effect(() => {
    const runtime = store.runtime();
    const scope = store.deviceScope();
    const ready = store.engineReady();
    const allowed = local();
    const current = untracked(info);
    if (!allowed || runtime.engineMismatch || (current && scope !== owner)) {
      untracked(() => reset(false));
      return;
    }
    if (runtime.installation && !ready && (store.starting() || store.startupFailure())) {
      owner = scope;
      untracked(() => info.set(runtime.installation));
    }
    if (!current || !ready) return;
    // A successful install is visible briefly when the user is looking at it.
    // Editing a form never waits on this acknowledgement.
    if (!showing()) {
      untracked(() => reset(true));
      return;
    }
    const timer = setTimeout(() => {
      if (store.engineReady() && active()) reset(true);
    }, 700);
    return () => clearTimeout(timer);
  });
  cleanup(() => finish(false));
  function wait() {
    if (store.engineReady()) return Promise.resolve(true);
    if (!configuring() || resume) return Promise.resolve(false);
    waiting.set(true);
    return new Promise<boolean>((resolve) => {
      resume = resolve;
    });
  }
  function offline() {
    if (store.starting()) return;
    store.startupFailure.set(null);
    reset(false);
  }
  return { info, active, configuring, showing, dirty, wait, back: () => finish(false), offline };
}

export type RuntimeSetup = ReturnType<typeof createRuntimeSetup>;
