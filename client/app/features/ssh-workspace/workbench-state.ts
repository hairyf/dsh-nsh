import { batch, cleanup, computed, signal } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { localDropPath } from "../../../shared/file-drop";
import {
  basename,
  childPath,
  dirname,
  dirty,
  document,
  inside,
  keepDrafts,
  relocated,
  remoteText,
  saved,
  tabId,
  takeDrafts,
  type BufferKind,
  type Document,
} from "./buffers";
import type { Remote } from "./rpc";
import { FileDialog } from "nsh/desktop";

interface RemoteFilesOptions {
  store: DshStore;
  remote: Remote;
  t: Translator;
  show: (path: string) => void;
  relocate: (path: string, to: string | null) => void;
}
type ExplorerAction = "new" | "mkdir" | "rename" | "delete";
type Operation = ExplorerAction | "copy" | "close" | "reload";
interface Prompt {
  action: Operation;
  path: string;
  folder?: boolean;
  version?: string;
}
type Translator = (zh: string, en: string) => string;

export function describeFailure(error: unknown, t: Translator) {
  const message = error instanceof Error ? error.message : String(error);
  const code = message.split(":")[0];
  switch (code) {
    case "conflict":
      return t(
        "文件已在服务器上更改。请查看服务器版本，或另存为新文件。",
        "File changed remotely. Review the server version or save a copy.",
      );
    case "binary":
      return t(
        "无法预览此文件，请下载到本机后打开。",
        "Can't preview this file. Download it to open it locally.",
      );
    case "not-empty":
      return t("只能删除空文件夹。", "Only empty folders can be deleted.");
    case "not-found":
      return t(
        "服务器上没有此路径，请刷新。",
        "Path no longer exists on the server. Refresh the file tree.",
      );
    case "already-exists":
      return t("同名文件或文件夹已存在。", "A file or folder with this name already exists.");
    case "permission-denied":
      return t("远程用户没有操作权限。", "The remote account does not have permission.");
    case "invalid-path":
      return t("远程路径无效或超出工作区。", "Invalid path or outside the workspace.");
    case "local-read":
      return t("无法读取本机文件，请重新选择。", "Can't read the local file. Choose it again.");
    case "local-not-file":
      return t(
        "请选择普通文件，暂不支持文件夹或链接。",
        "Choose a regular file. Folders and links aren't supported.",
      );
    case "local-write":
      return t(
        "无法保存到此位置，请换个文件名或目录。",
        "Can't save here. Choose a different name or folder.",
      );
    case "transfer-limit":
      return t("请选择不超过 2 GiB 的文件。", "Choose a file up to 2 GiB.");
    case "transfer-changed":
      return t("文件在传输时发生了变化，请重试。", "The file changed during transfer. Try again.");
    case "transfer-busy":
      return t("请等当前传输完成后重试。", "Wait for the current transfer to finish.");
    case "too-large":
      return t(
        "在线编辑仅支持 1 MiB 以内的文本文件。较大的文件可下载到本机。",
        "The editor supports text files up to 1 MiB. Download larger files to open them locally.",
      );
    default:
      return message;
  }
}

export function createRemoteFiles(p: RemoteFilesOptions) {
  // Each mounted Files tab is bound to a single transport. Never redirect a
  // pending action to the currently selected host after navigation.
  const { remote, t } = p;
  const recovered = takeDrafts(remote);
  const docs = signal<Document[]>(recovered);
  const selected = signal(recovered.length ? tabId(recovered[0]) : "");
  const current = computed(() => docs().find((d) => tabId(d) === selected()));
  const modified = computed(() => docs().filter(dirty));
  const notice = signal(
    recovered.length ? t("已恢复上次未保存的修改。", "Unsaved changes restored.") : "",
  );
  const error = signal("");
  const pending = signal("");
  const prompt = signal<Prompt | null>(null);
  const input = signal("");
  const refresh = signal(0);
  const editorRevision = signal(0);
  const reveal = signal<{ id: string; line: number } | null>(null);
  const busy = () => !!pending();
  const refreshExplorer = () => refresh.update((v) => v + 1);
  const searching = signal(false);
  if (recovered.length) p.show(recovered[0].path);
  let disposed = false;
  cleanup(() => {
    disposed = true;
    keepDrafts(remote, docs());
  });
  // Native Agent tools use their own SSH channel. Re-read clean buffers
  // after a turn, preserving any changes made while the request was in flight.
  cleanup(
    p.store.onSessionDone((row) => {
      const ws = remote.workspace;
      if (!ws || (row.workspaceId !== ws.id && row.cwd !== ws.path) || remote.closed()) return;
      refreshExplorer();
      void refreshDocuments();
    }),
  );
  async function refreshDocuments() {
    for (const before of docs()) {
      if (disposed || remote.closed()) return;
      if (dirty(before) || !docs().includes(before)) continue;
      const { path, kind } = before;
      try {
        const data = await remote.call("read", { path });
        if (disposed || !docs().includes(before)) continue;
        const next = document(path, data, kind);
        if (before.text === next.text && before.version === next.version) continue;
        batch(() => {
          docs.update((all) => all.map((item) => (item === before ? next : item)));
          if (selected() === tabId(before)) editorRevision.update((n) => n + 1);
        });
      } catch (e) {
        if (!disposed && docs().includes(before)) error.set(path + " · " + describeFailure(e, t));
      }
    }
  }

  function select(d: Document, line?: number) {
    if (disposed) return;
    selected.set(tabId(d));
    reveal.set(line ? { id: tabId(d), line: line - 1 } : null);
    p.show(d.path);
  }
  function browse() {
    selected.set("");
    reveal.set(null);
    error.set("");
    notice.set("");
  }
  function display(d: Document, line?: number) {
    batch(() => {
      const found = docs().some((item) => tabId(item) === tabId(d));
      docs.update((all) =>
        found ? all.map((item) => (tabId(item) === tabId(d) ? d : item)) : [...all, d],
      );
      if (found) editorRevision.update((n) => n + 1);
      select(d, line);
    });
  }
  function edit(id: string, text: string) {
    if (disposed || selected() !== id || current()?.kind !== "file") return;
    docs.update((all) => all.map((d) => (tabId(d) === id ? { ...d, text } : d)));
  }
  const dismiss = () => {
    if (!busy()) {
      prompt.set(null);
      error.set("");
    }
  };
  function ask(action: Operation, path: string, folder = false, version?: string) {
    error.set("");
    notice.set("");
    input.set(
      action === "rename" ? basename(path) : action === "copy" ? basename(path) + ".copy" : "",
    );
    prompt.set({ action, path, folder, version });
  }
  const destination = computed(() => {
    const item = prompt();
    if (!item) return null;
    const parent =
      item.action === "new" || item.action === "mkdir" ? item.path : dirname(item.path);
    return childPath(parent, input());
  });

  // Mutations and file opens are serialized. Tree and search own their
  // own read-only requests and do not replace or discard editor contents.
  async function run(label: string, operation: () => Promise<void>) {
    if (busy() || disposed || remote.closed()) return;
    pending.set(label);
    error.set("");
    notice.set("");
    try {
      await operation();
    } catch (e) {
      if (disposed) return;
      // Failed Save and close leaves the draft open, with access to the
      // server version and Save a copy actions in the editor.
      if (prompt()?.action === "close") prompt.set(null);
      error.set(describeFailure(e, t));
    } finally {
      if (!disposed) pending.set("");
    }
  }
  function transferGuard() {
    const scope = p.store.deviceScope();
    const generation = p.store.draftGeneration();
    return () =>
      !disposed &&
      !remote.closed() &&
      scope === p.store.deviceScope() &&
      generation === p.store.draftGeneration();
  }
  function upload(target: string, drop?: { uris: string[]; reveal: (path: string) => void }) {
    const valid = transferGuard();
    void run("upload", async () => {
      // Local sources can only come from the native picker or a native file drop.
      let files: string[];
      if (drop) files = drop.uris;
      else {
        const local = await FileDialog.openFile({
          title: t("上传文件到 ", "Upload to ") + remote.root.replace(/\/$/, "") + "/" + target,
          buttonLabel: t("上传", "Upload"),
        });
        if (!local) return;
        files = [local];
      }
      if (!valid() || !files.length) return;
      let first = "",
        failure = "",
        count = 0;
      for (const source of files) {
        let name = "";
        try {
          const local = drop ? localDropPath(source) : source;
          name = basename(local.replaceAll("\\", "/"));
          const path = childPath(target, name);
          if (!path) {
            failure ||= describeFailure("local-not-file", t);
            continue;
          }
          notice.set(t("正在上传 ", "Uploading ") + name);
          await remote.call("upload", { path, local });
          first ||= path;
          count++;
        } catch (err) {
          failure ||= name
            ? name + " · " + describeFailure(err, t)
            : t("请拖入本机文件。", "Drop a local file.");
        }
        if (!valid()) {
          if (!disposed) notice.set("");
          return;
        }
      }
      if (first) {
        refreshExplorer();
        drop?.reveal(first);
      }
      const failed = files.length - count;
      if (failed) {
        notice.set("");
        const summary =
          files.length === 1
            ? ""
            : t(
                `已上传 ${count} 个文件，${failed} 个失败。\n`,
                `Uploaded ${count}, ${failed} failed.\n`,
              );
        error.set(summary + failure);
      } else {
        notice.set(
          count === 1
            ? t("已上传 ", "Uploaded ") + basename(first)
            : t(`已上传 ${count} 个文件`, `Uploaded ${count} files`),
        );
      }
    });
  }
  function download(target: string) {
    const valid = transferGuard();
    void run("download", async () => {
      // The desktop picker supplies the destination, never the SSH host.
      const local = await FileDialog.saveFile({
        fileName: basename(target).replace(/[\\/:*?"<>|\p{Cc}]/gu, "_"),
        title: t("下载服务器文件", "Download server file"),
        buttonLabel: t("保存", "Save"),
      });
      if (!local || !valid()) return;
      notice.set(t("正在下载 ", "Downloading ") + basename(target));
      try {
        await remote.call("download", { path: target, local });
      } catch (err) {
        if (!disposed) notice.set("");
        throw err;
      }
      if (!disposed) notice.set(t("已下载 ", "Downloaded ") + basename(target));
    });
  }
  function open(path: string, kind: BufferKind = "file", line?: number, reload = false) {
    if (busy()) return;
    const existing = docs().find((d) => d.kind === kind && d.path === path);
    if (existing && !reload && kind === "file") return select(existing, line);
    void run(t("读取中", "Opening"), async () => {
      const result = await remote.call("read", { path });
      if (disposed) return;
      if (
        reload &&
        existing &&
        docs().find((d) => tabId(d) === tabId(existing))?.text !== existing.text
      ) {
        throw new Error(
          t(
            "加载期间文件有新的编辑，已保留本地内容。",
            "Edited during reload. Local changes were kept.",
          ),
        );
      }
      display(document(path, result, kind), line);
      prompt.set(null);
    });
  }
  function save(closeAfter = false) {
    const sent = current();
    if (!sent || !dirty(sent)) return;
    if (closeAfter ? prompt()?.action !== "close" || prompt()?.path !== sent.path : prompt())
      return;
    void run(t("保存中", "Saving"), async () => {
      const { version } = await remote.call("write", {
        path: sent.path,
        text: remoteText(sent),
        version: sent.version,
      });
      if (disposed) return;
      const updated = saved(docs(), sent, version);
      if (closeAfter) {
        // Only the exact snapshot sent to the server may be closed.
        replaceDocuments(
          updated.filter((d) => tabId(d) !== tabId(sent) || dirty(d) || d.version !== version),
        );
        prompt.set(null);
      } else docs.set(updated);
      refreshExplorer();
    });
  }
  function replaceDocuments(next: Document[]) {
    const oldIndex = docs().findIndex((d) => tabId(d) === selected());
    docs.set(next);
    if (oldIndex < 0 || current()) return;
    const first = next[Math.max(0, Math.min(next.length - 1, oldIndex))];
    if (first) select(first);
    else {
      browse();
      p.show("");
    }
  }
  function close(d: Document) {
    if (busy()) return;
    if (dirty(d)) {
      select(d);
      ask("close", d.path);
    } else replaceDocuments(docs().filter((item) => tabId(item) !== tabId(d)));
  }
  function reload(d: Document) {
    if (busy()) return;
    if (dirty(d)) ask("reload", d.path);
    else open(d.path, d.kind, undefined, true);
  }
  function request(action: ExplorerAction, path: string, folder: boolean) {
    if (busy() || remote.closed()) return;
    if (action === "new" || action === "mkdir") return ask(action, folder ? path : dirname(path));
    if (!path) return;
    if (modified().some((d) => inside(d.path, path))) {
      error.set(
        t(
          "请先保存或关闭此路径下未保存的文件。",
          "Save or close unsaved files under this path first.",
        ),
      );
      return;
    }
    if (action !== "delete" || folder) return ask(action, path, folder);
    const file = docs().find((d) => d.kind === "file" && d.path === path);
    if (file) return ask(action, path, false, file.version);
    // Bind the confirmation to the version offered to the user. A concurrent
    // edit between this read and the delete must be rejected by the server.
    void run(t("检查文件", "Checking file"), async () => {
      const { version } = await remote.call("read", { path, versionOnly: true });
      if (!disposed) ask(action, path, false, version);
    });
  }
  function confirm() {
    const op = prompt();
    if (!op || busy()) return;
    const { action, path } = op;
    if (action === "close") {
      replaceDocuments(docs().filter((d) => d.kind !== "file" || d.path !== path));
      dismiss();
      return;
    }
    if (action === "reload") return open(path, "file", undefined, true);
    const to = destination();
    if (action !== "delete" && (!to || to === path)) return;
    if (to && docs().some((d) => inside(d.path, to))) {
      error.set(
        t(
          "目标文件已打开，请先关闭该文件。",
          "Close the destination file before reusing its path.",
        ),
      );
      return;
    }
    void run(t("处理中", "Working"), async () => {
      if (action === "rename" || action === "delete") {
        if (modified().some((d) => inside(d.path, path)))
          throw new Error(t("该文件有未保存的编辑。", "There are unsaved edits."));
        if (action === "rename") await remote.call("rename", { path, to: to! });
        else await remote.call("delete", { path, version: op.version });
        if (disposed) return;
        const destination = action === "rename" ? to : null;
        p.relocate(path, destination);
        replaceDocuments(relocated(docs(), path, destination));
      } else if (action === "mkdir") {
        await remote.call("mkdir", { path: to! });
      } else {
        const text = action === "copy" ? remoteText(current()!) : "";
        const { version } = await remote
          .call("write", { path: to!, text, version: null })
          .catch((e) => {
            if (e instanceof Error && e.message.startsWith("conflict:"))
              throw new Error("already-exists:");
            throw e;
          });
        if (disposed) return;
        display(document(to!, { text, version }));
      }
      if (!disposed) {
        prompt.set(null);
        refreshExplorer();
      }
    });
  }
  return {
    remote,
    t,
    docs,
    current,
    selected,
    busy,
    pending,
    error,
    notice,
    prompt,
    input,
    destination,
    searching,
    refresh,
    refreshExplorer,
    upload,
    download,
    reveal,
    editorRevision,
    select,
    browse,
    edit,
    open,
    close,
    reload,
    save: () => save(),
    saveAndClose: () => save(true),
    request,
    confirm,
    dismiss,
    copy: (d: Document) => ask("copy", d.path),
  };
}
export type RemoteFiles = ReturnType<typeof createRemoteFiles>;
