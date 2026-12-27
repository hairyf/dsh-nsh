import type { DshStore } from "../../../shared/app-store";
import type { FileEntry } from "../../../shared/domain-types";
import { localWorkspace, relative } from "../../../shared/workspace-access";
import type { FilePickerOptions, PickerText } from "../../ui/file-picker-types";
import { displayPath, joinPath } from "../sessions/workspace-format";

export const unavailable = (t: PickerText) => t("当前远端不支持浏览工作区文件", "This remote does not support browsing workspace files");

// Keep cwd fixed even when browsing a child. The host resolves symlinks against
// this root, not the directory chosen in the picker or a path from the listing.
export function workspacePicker(store: DshStore, t: PickerText, cwd: string, directory: string, current: () => boolean): FilePickerOptions {
  const root = displayPath(cwd);
  const local = localWorkspace(store, cwd), scope = store.deviceScope?.(), generation = store.draftGeneration?.();
  const valid = () => current() && generation === store.draftGeneration?.() && scope === store.deviceScope?.() &&
    store.transcript().cwd === cwd && local === localWorkspace(store, cwd);
  const start = directory ? joinPath(root, directory) : root;
  return {
    mode: "file", local, scope, root, valid, testID: "detail-picker",
    directory: relative(root, start) === null ? root : start,
    async list(path, includeHidden) {
      if (!valid()) throw Error("picker/expired");
      if (!local) throw Error(unavailable(t));
      const name = relative(root, path);
      if (name === null) throw Error(t("请选择工作区内的目录", "Choose a folder inside this workspace"));
      const files = await store.requestAsync<FileEntry[]>("files/list", { cwd, path: name, includeIgnored: includeHidden });
      const entries = files.filter(f => f.name && !/[\\/]/.test(f.name) && f.name !== "." && f.name !== "..")
        .map(f => ({ name: f.name, path: joinPath(path, f.name), isDir: f.isDir }));
      return { path, entries };
    },
  };
}
