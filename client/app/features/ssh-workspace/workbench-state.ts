import { batch, cleanup, computed, signal } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import {
  basename,
  childPath,
  dirname,
  dirty,
  document,
  inside,
  keepDrafts,
  pendingSave,
  relocated,
  remoteText,
  saved,
  tabId,
  takeDrafts,
  type BufferKind,
  type Document,
} from "./buffers";
import { mergeText, type Side } from "./merge";
import type { Remote } from "./rpc";

interface RemoteFilesOptions {
  store: DshStore;
  remote: Remote;
  t: Translator;
  show: (path: string) => void;
  relocate: (path: string, to: string | null) => void;
}
type ExplorerAction = "new" | "mkdir" | "rename" | "delete";
type Operation = ExplorerAction | "copy" | "close" | "reload";
type Prompt =
  | {
      action: Operation;
      path: string;
      folder?: boolean;
      version?: string;
    }
  | MergeRequest;
export interface MergeRequest {
  action: "merge";
  path: string;
  draft: Document;
  server: Document;
  merge: ReturnType<typeof mergeText>;
}
type Translator = (zh: string, en: string) => string;

export function describeFailure(error: unknown, t: Translator) {
  const message = error instanceof Error ? error.message : String(error);
  const code = message.split(":")[0];
  switch (code) {
    case "ssh/host-key-verification-failed":
      return t(
        "请在终端核对主机指纹后再连接。",
        "Verify the host fingerprint in a terminal before connecting.",
      );
    case "ssh/authentication-failed":
      return t(
        "SSH 登录失败，请检查用户名、密码或密钥。",
        "SSH sign-in failed. Check the user, password or key.",
      );
    case "ssh/network-error":
      return t(
        "无法连接到主机，请检查网络、主机地址和端口。",
        "Cannot reach this host. Check your network, host address and port.",
      );
    case "ssh/timeout":
      return t("SSH 连接超时，请检查网络后重试。", "SSH timed out. Check the network and retry.");
    case "ssh/reconnecting":
      return t("正在重新连接，请稍后重试。", "Reconnecting. Try again in a moment.");
    case "ssh/sftp-unavailable":
      return t("远程主机未启用 SFTP。", "SFTP is unavailable on the remote host.");
    case "conflict":
      return t(
        "文件已在服务器上更改。请查看服务器版本，或另存为新文件。",
        "File changed remotely. Review the server version or save a copy.",
      );
    case "binary":
      return t(
        "无法编辑二进制文件或非 UTF-8 文件。",
        "Binary or non-UTF-8 file. Cannot open as text.",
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
    case "too-large":
      return t(
        "只能读取和保存不超过 1 MiB 的文本文件。",
        "Only text files up to 1 MiB can be opened and saved.",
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
    recovered.length
      ? t(
          "已恢复未保存的编辑。保存时会检查服务器版本。",
          "Unsaved edits restored. Saving checks the server version.",
        )
      : "",
  );
  const error = signal("");
  const conflict = signal("");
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
  const reconnecting = describeFailure("ssh/reconnecting", t);
  const unconfirmed = t(
    "上次操作的结果尚未确认，请检查后再重试。",
    "The last operation was not confirmed. Check the result before retrying.",
  );
  const filesUpdated = () => {
    if (error() === reconnecting) error.set(unconfirmed);
    refreshExplorer();
    void refreshDocuments();
  };
  remote.filesUpdated = filesUpdated;
  cleanup(() => {
    disposed = true;
    if (remote.filesUpdated === filesUpdated) remote.filesUpdated = undefined;
    keepDrafts(remote, docs());
  });
  // Native Agent tools use their own SSH channel. Re-read clean buffers
  // after a turn, preserving any changes made while the request was in flight.
  cleanup(
    p.store.onSessionDone((row) => {
      const ws = remote.workspace;
      if (!ws || (row.workspaceId !== ws.id && row.cwd !== ws.path) || remote.closed()) return;
      filesUpdated();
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
        const message = describeFailure(e, t);
        if (!disposed && !error() && docs().includes(before) && message !== reconnecting)
          error.set(path + " · " + message);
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
  async function run(label: string, operation: () => Promise<void>, saving?: Document) {
    if (busy() || disposed || remote.closed()) return;
    pending.set(label);
    error.set("");
    conflict.set("");
    notice.set("");
    try {
      await operation();
    } catch (e) {
      if (disposed) return;
      // Failed Save and close leaves the draft open, with access to the
      // server version and Save a copy actions in the editor.
      if (prompt()?.action === "close") prompt.set(null);
      const reason = e instanceof Error ? e.message : String(e);
      if (saving && !/^ssh\/(reconnecting|disconnected|timeout|network-error)(:|$)/.test(reason)) {
        docs.update((all) => pendingSave(all, saving, saving.unconfirmed));
      }
      if (saving && /^conflict(:|$)/.test(reason)) {
        conflict.set(tabId(saving));
        error.set(
          t("服务器上的文件已更改，草稿已保留。", "The server file changed. Your draft was kept."),
        );
      } else {
        const message = describeFailure(e, t);
        error.set(
          message === reconnecting && remote.latency() !== "reconnecting" ? unconfirmed : message,
        );
      }
    } finally {
      if (!disposed) pending.set("");
    }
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
  function compare() {
    const before = current();
    if (!before || !dirty(before) || prompt()) return;
    void run(t("读取服务器版本", "Reading server version"), async () => {
      const { path } = before;
      const result = await remote.call("read", { path });
      const draft = current();
      if (disposed || !draft || tabId(draft) !== tabId(before) || !dirty(draft)) return;
      const server = document(path, result);
      // The server may have committed the write before its reply was lost.
      // In that case an undo since the write is a local change too.
      const base = draft.unconfirmed === server.text ? server.text : draft.original;
      prompt.set({
        action: "merge",
        path,
        draft,
        server,
        merge: mergeText(base, draft.text, server.text),
      });
    });
  }
  function applyMerge(choices: Side[]) {
    const op = prompt();
    if (op?.action !== "merge" || disposed || busy()) return;
    const text = op.merge.resolve(choices);
    if (text === null) return;
    dismiss();
    if (current() !== op.draft) {
      error.set(t("草稿已更改，请重新对比。", "The draft changed. Compare again."));
      return;
    }
    // Rebase the draft only. Saving still has to match this server snapshot.
    display({ ...op.server, text });
  }
  function save(closeAfter = false) {
    const sent = current();
    if (!sent || !dirty(sent)) return;
    if (closeAfter ? prompt()?.action !== "close" || prompt()?.path !== sent.path : prompt())
      return;
    void run(
      t("保存中", "Saving"),
      async () => {
        if (remote.latency() === "reconnecting") throw new Error("ssh/reconnecting");
        // Protect even edits that return to the original text while the write is in flight.
        docs.update((all) => pendingSave(all, sent, sent.text));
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
      },
      sent,
    );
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
      const { version } = await remote.call("read", { path });
      if (!disposed) ask(action, path, false, version);
    });
  }
  function confirm() {
    const op = prompt();
    if (!op || op.action === "merge" || busy()) return;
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
    reveal,
    editorRevision,
    select,
    browse,
    edit,
    open,
    close,
    reload,
    compare,
    applyMerge,
    canCompare: () => !!current() && dirty(current()!) && conflict() === selected(),
    save: () => save(),
    saveAndClose: () => save(true),
    request,
    confirm,
    dismiss,
    copy: (d: Document) => ask("copy", d.path),
  };
}
export type RemoteFiles = ReturnType<typeof createRemoteFiles>;
