import { computed, effect, linkedSignal } from "nsh";
import type {
  ModelDirectory,
  ModelDirectoryResolver,
  ModelDirectoryState,
  ModelSelection,
} from "@dsh-nsh/extensions";
import type { DshStore } from "../shared/app-store";
import type { ExtensionScope } from "./cordis";
import { extensionEvents } from "./extension-events";

// NSH binds one foreground conversation. A directory is valid only for that
// binding, even if the same session is reopened after a device/scope change.
export function modelDirectories(store: DshStore, current: () => boolean) {
  const events = extensionEvents(store.management);
  const listeners = new Set<() => void>();
  const session = () => store.activeSessionId?.() ?? null;
  const identity = () => store.draftGeneration?.() ?? 0;
  const pending = linkedSignal((): ModelSelection | null => {
    session();
    return null;
  });
  const failure = linkedSignal((): string | null => {
    session();
    return null;
  });
  const empty: string[] = [];
  const groups = computed(() => {
    const byProvider = new Map<
      string,
      { id: string; name: string; efforts: readonly string[] }[]
    >();
    for (const model of store.models?.() ?? []) {
      let list = byProvider.get(model.provider);
      if (!list) byProvider.set(model.provider, (list = []));
      list.push({ id: model.id, name: model.label, efforts: [...(model.efforts ?? [])] });
    }
    return [...byProvider].map(([id, models]) => ({ id, models }));
  });
  let owner: string | null | undefined;
  let generation: number | undefined;
  let snapshot: ModelDirectoryState | undefined;
  function read(): ModelDirectoryState {
    const entry = store.currentModel?.();
    const provider = entry?.provider ?? store.sessionProvider?.();
    const model = entry?.id ?? store.transcript?.().model;
    const effort = session() ? store.transcript?.().effort : store.settings?.().defaultEffort;
    const selection =
      provider && model
        ? { provider, model, ...(effort ? { reasoningEffort: effort } : {}) }
        : null;
    const failures = store.catalogErrors?.() ?? empty;
    const loading = store.catalogPending?.();
    const error = failure() ?? ((!groups().length && failures[0]) || null);
    const previous = snapshot?.current;
    if (
      snapshot &&
      snapshot.groups === groups() &&
      snapshot.failures === failures &&
      previous?.provider === selection?.provider &&
      previous?.model === selection?.model &&
      previous?.reasoningEffort === selection?.reasoningEffort &&
      snapshot.error === error &&
      snapshot.pending === pending() &&
      (snapshot.status === "loading") === !!loading
    )
      return snapshot;
    return (snapshot = {
      current: selection,
      pending: pending(),
      routable: !selection || (!entry && loading) ? null : !!entry,
      status: pending() ? "selecting" : loading ? "loading" : error ? "error" : "ready",
      failures,
      groups: groups(),
      error,
    });
  }
  let previous: ModelDirectoryState | undefined;
  effect(() => {
    const id = session();
    const changed = owner !== id || generation !== identity();
    if (changed) {
      owner = id;
      generation = identity();
      snapshot = undefined;
      if (previous) listeners.clear();
    }
    const next = read();
    const last = previous;
    previous = next;
    if (!last || last === next) return;
    const subscribers = [...listeners];
    queueMicrotask(() => {
      if (!current() || id !== session()) return;
      if (changed) events.sessionChanged(id);
      const selection = next.current;
      if (
        selection &&
        (changed ||
          selection.model !== last.current?.model ||
          selection.provider !== last.current.provider ||
          selection.reasoningEffort !== last.current.reasoningEffort)
      )
        events.modelChanged({ sessionId: id, ...selection });
      for (const notify of subscribers) if (listeners.has(notify)) notify();
    });
  });
  return (scope: ExtensionScope): ModelDirectoryResolver => {
    let cached: { id: string | null; generation: number; directory: ModelDirectory } | undefined;
    function check() {
      if (!scope.live() || !current()) throw Error("Extension disposed");
    }
    async function refreshCatalog() {
      check();
      if (!store.engineReady()) throw Error("Model catalog unavailable");
      await store.readCatalog(true);
      check();
    }
    function directoryFor(sessionId: string | null | undefined): ModelDirectory {
      check();
      const id = sessionId ?? null;
      if (id !== session()) throw Error("Session is not active");
      const token = identity();
      if (cached?.id === id && cached.generation === token) return cached.directory;
      const active = () => scope.live() && current() && session() === id && identity() === token;
      function getSnapshot() {
        if (!active()) throw Error("Model directory expired");
        return read();
      }
      const directory: ModelDirectory = {
        store: {
          getSnapshot,
          subscribe(listener) {
            getSnapshot();
            const notify = () => {
              if (!active()) return;
              try {
                listener();
              } catch {
                store.showNotice("DSH", "Model subscription failed", "error");
              }
            };
            listeners.add(notify);
            return scope.track(() => listeners.delete(notify));
          },
        },
        async load() {
          getSnapshot();
          if (!store.engineReady()) throw Error("Model catalog unavailable");
          await store.readCatalog();
          return getSnapshot();
        },
        async select(selection) {
          const error = { code: "model/unavailable", message: "Model selection unavailable" };
          if (!active() || !store.engineReady() || store.syncing() || store.sending() || pending())
            return { ok: false, error };
          const { provider, model, reasoningEffort } = selection;
          pending.set({ provider, model, reasoningEffort });
          failure.set(null);
          try {
            if (active() && store.selectModel(provider, model, reasoningEffort))
              return { ok: true, value: undefined };
          } catch {
            error.message = "Model selection failed";
          } finally {
            pending.set(null);
          }
          if (active()) failure.set(error.message);
          return { ok: false, error };
        },
      };
      cached = { id, generation: token, directory };
      return directory;
    }
    return { directoryFor, refreshCatalog };
  };
}
