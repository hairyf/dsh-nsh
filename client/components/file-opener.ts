import { batch, cleanup, computed, effect, linkedSignal, untracked } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { FilePreviewRequest } from "../shared/contracts/rpc";
import { previewPath } from "../shared/file-preview";
import type { DraftImage } from "../shared/prompt-images";

export type FileTarget = { name: string; request?: FilePreviewRequest; draft?: DraftImage };

// Only the mounted classic chat can route a file to its detail panel.
const openers = new WeakMap<DshStore, ReturnType<typeof bindFileOpener>>();
export function fileOpener(store: DshStore) {
  return openers.get(store);
}

export function bindFileOpener(store: DshStore, reveal: () => void) {
  const owner = computed(() => JSON.stringify([
    store.deviceScope(), store.activeSessionId(), store.transcript().cwd, store.draftGeneration(),
  ]));
  const selection = linkedSignal<FileTarget | null>(() => { owner(); return null; });
  effect(() => {
    const draft = selection()?.draft;
    if (draft && !store.draftImages().includes(draft)) untracked(() => selection.set(null));
  });
  function open(target: FileTarget) {
    batch(() => { selection.set(target); reveal(); });
  }
  function workspace(path: string) {
    const { cwd } = store.transcript();
    const name = cwd && previewPath(cwd, path);
    if (cwd && name) open({ name, request: { path: name, cwd, sessionId: store.activeSessionId() ?? undefined } });
  }
  function resolve(url: string) {
    const { cwd } = store.transcript();
    if (!cwd) return null;
    try {
      const path = decodeURIComponent(url.split(/[?#]/, 1)[0]).replace(/^file:\/\/(?=\/)/i, "")
        .replace(/^\/(?=[a-z]:\/)/i, "");
      if (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return null;
      return previewPath(cwd, path.replace(/:\d+(?::\d+)?$/, ""));
    } catch { return null; }
  }
  const opener = { selection, open, workspace, resolve };
  openers.set(store, opener);
  cleanup(() => { if (openers.get(store) === opener) openers.delete(store); });
  return opener;
}
