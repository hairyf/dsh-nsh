import { computed, signal, Storage } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { translator } from "../../pages/layout";

// A drawer and a folded rail can coexist. Both edit the same device preference.
type Kind = "unpinned" | "archivedWorkspaces";
const preferences = new WeakMap<DshStore, Map<string, ReturnType<typeof loadVisibility>>>();

function loadVisibility(store: DshStore, scope: string, kind: Kind) {
  const key = "sidebar." + kind + ".v1:" + scope;
  const hidden = signal<string[]>([]);
  const t = translator(store);
  function warn(message: string) {
    if (store.deviceScope() === scope) {
      store.showNotice(t("侧栏", "Sidebar"), message, "warning");
    }
  }
  // Merge clicks made while the saved device preference is still loading.
  let pending: Map<string, boolean> | undefined = new Map();
  let writes = Storage.getItem(key)
    .then((raw) => {
      if (!raw) return;
      const saved: unknown = JSON.parse(raw);
      if (!Array.isArray(saved)) return;
      const ids = new Set(saved.filter((id): id is string => typeof id === "string"));
      for (const [id, value] of pending ?? []) {
        if (value) ids.add(id);
        else ids.delete(id);
      }
      hidden.set([...ids]);
    })
    .catch(() =>
      warn(
        kind === "unpinned"
          ? t("无法读取侧栏固定状态", "Could not load pinned shortcuts")
          : t("无法读取已归档工作区", "Could not load archived workspaces"),
      ),
    )
    .finally(() => {
      pending = undefined;
    });

  function setHidden(id: string, value: boolean) {
    pending?.set(id, value);
    hidden.update((ids) =>
      value ? [...new Set([...ids, id])] : ids.filter((item) => item !== id),
    );
    writes = writes
      .then(() => Storage.setItem(key, JSON.stringify(hidden())))
      .catch(() =>
        warn(
          kind === "unpinned"
            ? t("无法保存侧栏固定状态", "Could not save pinned shortcuts")
            : t("无法保存已归档工作区", "Could not save archived workspaces"),
        ),
      );
  }
  return { hidden, setHidden };
}

export function sidebarVisibility(store: DshStore, kind: Kind) {
  const devices = preferences.get(store) ?? new Map<string, ReturnType<typeof loadVisibility>>();
  preferences.set(store, devices);
  return computed(() => {
    const scope = store.deviceScope();
    const key = kind + ":" + scope;
    let visibility = devices.get(key);
    if (!visibility) {
      visibility = loadVisibility(store, scope, kind);
      devices.set(key, visibility);
    }
    return visibility;
  });
}
