import { isLocalPickerDevice, relative } from "../../shared/workspace-access";
export { isLocalPickerDevice, relative };
import type { DshStore } from "../../shared/app-store";
import type { FileEntry, WorkspaceRecord } from "../../shared/domain-types";
import { isSshPath } from "../../shared/ssh-workspace";
import { displayPath, parentPath, pathBasename } from "../features/sessions/workspace-format";
import type { FilePickerListing, FilePickerSource } from "./file-picker-types";

export function pickerCrumbs(list: FilePickerListing, root?: string) {
  const result = list.crumbs?.slice() ?? [];
  if (!list.crumbs) {
    for (let path = list.path; path;) {
      result.unshift({ path });
      const parent = parentPath(path);
      if (parent === path) break;
      path = parent;
    }
  }
  if (list.path && result.at(-1)?.path !== list.path) result.push({ path: list.path });
  return result
    .filter((c) => !root || relative(root, c.path) !== null)
    .map((c) => ({ path: c.path, name: c.name || pathBasename(c.path) }));
}

export function storePickerSource(
  store: DshStore,
  directory?: string,
  current?: () => boolean,
): FilePickerSource {
  const local = isLocalPickerDevice(store),
    scope = store.deviceScope(),
    pid = store.runtime().dshPid;
  const valid = () =>
    scope === store.deviceScope() &&
    pid === store.runtime().dshPid &&
    local === isLocalPickerDevice(store) &&
    (current?.() ?? true);
  const remoteWorkspace = (w: WorkspaceRecord) => !!w.execHostId || isSshPath(w.path);
  const roots = store.workspaces().filter((w) => !remoteWorkspace(w));
  const cwd = store.transcript().cwd;
  const remotePath = (path: string) =>
    isSshPath(path) ||
    store.workspaces().some((w) => remoteWorkspace(w) && relative(w.path, path) !== null);
  const start = [directory, cwd, roots[0]?.path].find((path) => path && !remotePath(path));
  const zh = store.settings().lang === "zh-CN";
  return {
    local,
    scope,
    valid,
    directory: local ? start || "" : "",
    async list(path, includeHidden) {
      if (!valid()) throw Error("picker/expired");
      // files/list resolves on the service machine, never on its gateway peer.
      if (!local) {
        const message = zh
          ? "当前远端设备不支持浏览子目录"
          : "This remote device cannot list subfolders";
        if (path || !roots.length) throw Error(message);
        return {
          path: "",
          crumbs: [{ path: "", name: zh ? "工作区" : "Workspaces" }],
          entries: roots.map((w) => ({ path: w.path, name: w.name, isDir: true })),
        };
      }
      const first = store.workspaces()[0];
      if (path ? remotePath(path) : first && remoteWorkspace(first)) {
        throw Error(
          zh ? "无法在本机浏览远程目录" : "Cannot browse a remote directory on this device",
        );
      }
      const entries = await store.requestAsync<FileEntry[]>("files/list", {
        cwd: path || undefined,
        includeIgnored: includeHidden,
      });
      const resolved = path || (entries.length ? parentPath(entries[0].path) : "");
      if (!resolved) throw Error(zh ? "无法确定默认目录" : "Default directory unavailable");
      return {
        path: displayPath(resolved),
        entries: entries
          .filter((e) => !isSshPath(e.path))
          .map((e) => ({ ...e, path: displayPath(e.path) })),
      };
    },
  };
}
