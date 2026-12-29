import { computed, signal, Storage } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { translator } from "../../pages/layout";

// A drawer and a folded rail can coexist. Both edit the same device preference.
const preferences = new WeakMap<DshStore, Map<string, ReturnType<typeof loadPins>>>();

function loadPins(store: DshStore, scope: string) {
  const key = "sidebar.unpinned.v1:" + scope;
  const hidden = signal<string[]>([]);
  const t = translator(store);
  function warn(message: string) {
    if (store.deviceScope() === scope) {
      store.showNotice(t("侧栏", "Sidebar"), message, "warning");
    }
  }
  // Merge clicks made while the saved device preference is still loading.
  let pending: Map<string, boolean> | undefined = new Map();
  let writes = Storage.getItem(key).then(raw => {
    if (!raw) return;
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return;
    const pages = new Set(saved.filter((page): page is string => typeof page === "string"));
    for (const [page, unpinned] of pending ?? []) {
      if (unpinned) pages.add(page);
      else pages.delete(page);
    }
    hidden.set([...pages]);
  }).catch(() => warn(t("无法读取侧栏固定状态", "Could not load pinned shortcuts")))
    .finally(() => { pending = undefined; });

  function setPinned(page: string, pinned: boolean) {
    pending?.set(page, !pinned);
    hidden.update(pages => pinned ? pages.filter(id => id !== page) : [...pages, page]);
    writes = writes.then(() => Storage.setItem(key, JSON.stringify(hidden())))
      .catch(() => warn(t("无法保存侧栏固定状态", "Could not save pinned shortcuts")));
  }
  return { hidden, setPinned };
}

export function sidebarPins(store: DshStore) {
  const devices = preferences.get(store) ?? new Map<string, ReturnType<typeof loadPins>>();
  preferences.set(store, devices);
  return computed(() => {
    const scope = store.deviceScope();
    let pins = devices.get(scope);
    if (!pins) {
      pins = loadPins(store, scope);
      devices.set(scope, pins);
    }
    return pins;
  });
}
