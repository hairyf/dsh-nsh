import { selectedProvider, canRecord, speechCatalog } from "./guidance";
import { isPluginInstalled } from "../types";
import { computed, effect, lifecycle, signal, Sound } from "nsh";
import type { DshStore } from "../../../client/shared/app-store";
import type { SpeechCatalog, SpeechStatus } from "./contracts";

import { readBundle, inputBundle } from "./meta";
export { readBundle, inputBundle } from "./meta";

export function speechOwner(store: DshStore) {
  const r = store.runtime();
  return lifecycle() !== "background" && store.engineReady()
    ? JSON.stringify([store.deviceScope?.() ?? r.profile, r.dshPid, r.dshUrl, r.serverUrl])
    : "";
}

function canProbe(store: DshStore, name: string) {
  if (!store.management) return false;
  const bundle = store.management.bundles().find((b) => b.name === name);
  if (!bundle) return isPluginInstalled(store, name);
  if (bundle.error || bundle.availability === "missing" || (bundle.installed && !bundle.enabled))
    return false;
  if (
    !bundle.installed &&
    (!bundle.official || !["installation", "profile"].includes(bundle.availability))
  )
    return false;
  return !store.management
    .plugins()
    .some(
      (row) =>
        (row.moduleName === name ||
          bundle.rows?.some((r) => r.entryId === row.entryId || r.moduleName === row.moduleName)) &&
        (!row.enabled || ["failed", "disposed", "inactive"].includes(row.fiberPhase ?? "")),
    );
}

function enabled(store: DshStore, name: string) {
  return (
    store.management.bundles().find((b) => b.name === name)?.enabled ??
    isPluginInstalled(store, name)
  );
}

function state(store: DshStore) {
  function probe<T>(bundle: string, load: () => Promise<T>) {
    const owner = computed(() => (canProbe(store, bundle) ? speechOwner(store) : ""));
    const result = signal<{ owner: string; value: T } | undefined>(undefined);
    let generation = 0;
    async function refresh() {
      const target = owner(),
        token = ++generation;
      if (!target) return;
      const value = await load();
      if (token === generation && target === owner()) result.set({ owner: target, value });
      if (target === owner()) return value;
    }
    function watch() {
      effect(() => {
        const target = owner();
        let live = true,
          timer: number;
        async function poll() {
          if (!live) return;
          await refresh();
          if (live) timer = setTimeout(poll, 30000);
        }
        queueMicrotask(() => {
          if (!live) return;
          result.set(undefined);
          if (target) void poll();
        });
        return () => {
          live = false;
          ++generation;
          clearTimeout(timer);
        };
      });
    }
    return {
      owner,
      watch,
      refresh,
      value: () => {
        const current = result();
        return current && current.owner === owner() ? current.value : undefined;
      },
    };
  }
  const reader = probe(readBundle, () =>
    Promise.all([
      store.requestAsync<SpeechStatus>("voice/status").catch(() => undefined),
      Sound.available().catch(() => false),
    ]),
  );
  const recorder = probe(inputBundle, () =>
    Promise.all([
      store
        .requestAsync<SpeechCatalog>("voice/catalog")
        .then(speechCatalog)
        .catch(() => undefined),
      store.requestAsync<boolean>("voice/inputAvailable").catch(() => false),
    ]),
  );
  const status = () => reader.value()?.[0];
  const output = () => reader.value()?.[1] === true;
  const catalog = () => recorder.value()?.[0];
  const input = () => recorder.value()?.[1] === true && enabled(store, inputBundle);
  const provider = () => selectedProvider(catalog() ?? null);
  const language = () => {
    const saved = catalog()?.selection.language;
    return saved && provider()?.languages.includes(saved) ? saved : "auto";
  };
  const ready = () => {
    const c = catalog(),
      p = provider();
    return (
      !!c &&
      !!p &&
      !!p.id &&
      canRecord(p) &&
      p.languages.includes(language()) &&
      Number.isSafeInteger(c.maxAudioBytes) &&
      c.maxAudioBytes >= 46 &&
      Number.isFinite(c.maxDurationSeconds) &&
      c.maxDurationSeconds >= 1
    );
  };
  const canPlay = () => {
    const s = status(),
      f = s?.synthesis;
    return (
      enabled(store, readBundle) &&
      output() &&
      s?.state === "ready" &&
      !!f &&
      f.voices.includes(f.voice) &&
      Number.isInteger(f.sampleRate) &&
      f.sampleRate >= 8000 &&
      f.sampleRate <= 96000
    );
  };
  function watch() {
    reader.watch();
    recorder.watch();
  }
  const refresh = () => Promise.all([reader.refresh(), recorder.refresh()]);
  return {
    readOwner: reader.owner,
    inputOwner: recorder.owner,
    refreshInput: recorder.refresh,
    dictationOwner: () => (enabled(store, inputBundle) ? recorder.owner() : ""),
    watch,
    canPlay,
    language,
    status,
    catalog,
    provider,
    ready,
    output,
    input,
    refresh,
  };
}
// Child session stores project a separate transcript/draft, but share the
// host's plugin inventory and the capability probes watched by the app.
const states = new WeakMap<DshStore["management"] | DshStore, ReturnType<typeof state>>();
export function speech(store: DshStore) {
  const host = store.management ?? store;
  let current = states.get(host);
  if (!current) states.set(host, (current = state(store)));
  return current;
}
