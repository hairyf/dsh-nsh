import { batch, cleanup, computed, effect, linkedSignal, platform, untracked } from "nsh";
import type { DshStore } from "../shared/app-store";
import type { FilePreviewRequest, RpcResult } from "../shared/contracts/rpc";
import { previewError, previewPath } from "../shared/file-preview";
import { registeredLocalWorkspace } from "../shared/workspace-access";
import type { DraftImage } from "../shared/prompt-images";

export type FileTarget = { name: string; request?: FilePreviewRequest; draft?: DraftImage; line?: number };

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
  let serial = 0;
  function open(target: FileTarget) {
    serial++;
    batch(() => { selection.set(target); reveal(); });
  }
  async function workspace(path: string): Promise<void> {
    const { cwd } = store.transcript();
    const name = cwd && previewPath(cwd, path);
    if (!cwd || !name) return;
    const request = { path: name, cwd, sessionId: store.activeSessionId() ?? undefined };
    const target = { name, request };
    if (!platform.desktop || platform.idiom === "terminal" || !registeredLocalWorkspace(store, cwd)) return open(target);
    const source = owner(), key = ++serial, previous = selection();
    const current = () => serial === key && source === owner() && selection() === previous && registeredLocalWorkspace(store, cwd);
    const t = (zh: string, en: string) => store.settings().lang === "zh-CN" ? zh : en;
    try {
      const preference = store.settings().fileLinkOpenBehavior ?? "auto";
      const result = await store.requestAsync<RpcResult<"files/open">>("files/open", { ...request, preference });
      if (!current()) return;
      if (result?.action === "inline_preview") open(target);
      else if (result?.action === "revealed_in_file_manager")
        store.showNotice(name, t("已在系统文件管理器中显示。", "Shown in the file manager."));
      else if (result?.action === "opened_external")
        store.showNotice(name, t("已用系统默认应用打开。", "Opened in the default app."));
      else throw Error("files/open-failed");
    } catch (reason) {
      if (!current()) return;
      // Older native hosts support files/preview but not the routing command.
      if (reason instanceof Error && reason.message === "unknown dispatch action: files/open") return open(target);
      store.showNotice(name, previewError(reason, t), "error");
    }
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
  cleanup(() => { serial++; if (openers.get(store) === opener) openers.delete(store); });
  return opener;
}
