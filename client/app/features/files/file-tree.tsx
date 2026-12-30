import { PathLabel } from "../../../components/native/path-label";
import { batch, cleanup, Clipboard, computed, effect, linkedSignal, platform, signal, type Signal, Text, View } from "nsh";
import {
  ContextMenu,
  Input,
  Menu,
  Toolbar,
  ToolbarGroup,
  Tree,
  type TreeEntry,
  type TreeItem,
  type TreeRef,
} from "nsh/base";
import { alpha, Button, colors, fieldText, Icon, menuPopup, RoundButton } from "../../../components/gallery-ui";
import { Action, Separator, Tool } from "../sessions/controls";
import { SidebarDialog, type Prompt } from "../sessions/sidebar-dialog";
import type { FileEntry } from "../../../shared/domain-types";
import type { RpcParams, RpcResult } from "../../../shared/contracts/rpc";
import { localDropPath } from "../../../shared/file-drop";
import { previewError } from "../../../shared/file-preview";
import { localWorkspace, registeredLocalWorkspace } from "../../../shared/workspace-access";
import { isSshPath, workspacePath } from "../ssh-workspace/active";
import { basename, dirname } from "../ssh-workspace/buffers";
import { describeFailure, type RemoteFiles } from "../ssh-workspace/workbench-state";
import { note, row, type DetailData } from "../workspace/parts";

const folderColors = new Map(Object.entries({
  ".git": "#dd6542", ".github": "#9672d6", node_modules: "#74a341", docs: "#d99a31",
  src: "#2ea695", tests: "#bc6da6", assets: "#9a76d6", dist: "#8d94a3",
}));
const badges = new Map<string, [string, string]>();
function badge(extensions: string, label: string, tint: string) {
  for (const ext of extensions.split(" ")) badges.set(ext, [label, tint]);
}
badge("tsx", "TX", "#1686ac");
badge("ts mts cts", "TS", "#347aca");
badge("js mjs cjs", "JS", "#b78c1f");
badge("jsx", "JX", "#228ca5");
badge("gitignore gitattributes gitmodules", "Git", "#d66444");
badge("json jsonc", "{}", "#b48728");
badge("md mdx", "M↓", "#5885c1");
badge("css scss less", "#", "#9966d2");
badge("html xml vue", "<>", "#d97b47");
badge("yaml yml toml ini env", "=", "#369987");
badge("rs", "Rs", "#c17251");
badge("py", "Py", "#428abc");
badge("sh bash ps1 cmd", ">_", "#34936e");
badge("png jpg jpeg webp svg gif ico", "◇", "#c5619a");

export function FileGlyph(p: { path: string; folder?: boolean; expanded?: boolean }) {
  const name = computed(() => p.path.split(/[\\/]/).at(-1)!.toLowerCase());
  const mark = computed(() => badges.get(name().split(".").at(-1)!));
  return <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
    <If when={p.folder} else={
      <If when={!!mark()} else={<Icon name="file" size={16} tint={colors.muted} />}>
        <View style={{ width: 18, height: 16, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 11, lineHeight: 16, fontWeight: "700", color: mark()?.[1] ?? colors.muted }}>{mark()?.[0]}</Text>
        </View>
      </If>
    }>
      <Icon name={p.expanded ? "folder-open" : "folder"} size={17} tint={folderColors.get(name()) ?? "#6595cf"} />
    </If>
  </View>;
}

function parent(path: string) {
  return path.substring(0, path.lastIndexOf("/"));
}

function containsPath(directory: string, path: string) {
  return path === directory || path.startsWith(directory + "/");
}

async function clipboardFiles() {
  try {
    return await Clipboard.readFiles();
  } catch {
    // Tree-to-tree copies still work when the system clipboard is unavailable.
    return [];
  }
}

type Mutation = Omit<RpcParams<"files/manage">, "cwd">;
type Refresh = (path: string, moved?: string) => void;
export type CopiedEntry = { path: string; signature: Promise<string> };

function treeActions(
  model: DetailData,
  copied: Signal<CopiedEntry | null>,
  refresh: Refresh,
  ssh?: RemoteFiles | null,
) {
  const { store, t } = model;
  const hovered = signal<string | null>(null);
  const busy = signal(false);
  const enabled = computed(
    () =>
      platform.desktop &&
      !ssh &&
      !isSshPath(workspacePath(store)) &&
      registeredLocalWorkspace(store, store.transcript().cwd ?? ""),
  );
  const prompt = signal<Prompt | null>(null);
  const cwd = store.transcript().cwd;
  const device = store.deviceScope(), generation = store.draftGeneration();
  let disposed = false;
  cleanup(() => { disposed = true; });
  // Files remounts its tree whenever the device, session or workspace changes.
  const current = () => !disposed && enabled() && device === store.deviceScope() &&
    generation === store.draftGeneration() && cwd === store.transcript().cwd;
  const ready = () => current() && !busy();
  // SSH accepts native drops, but must never enable the local file menu or clipboard.
  const canDrop = () =>
    ssh
      ? platform.desktop && !disposed && !ssh.remote.closed() && !ssh.busy() && !ssh.prompt()
      : ready();
  async function manage(request: Mutation, title: string) {
    if (!cwd || !ready()) return false;
    busy.set(true);
    try {
      const result = await store.requestAsync<RpcResult<"files/manage">>("files/manage", { cwd, ...request });
      if (!current()) return false;
      const moved = request.action === "rename" || request.action === "delete" ? request.path : undefined;
      const source = copied();
      if (moved && source && containsPath(moved, source.path)) copied.set(null);
      refresh(request.action === "delete" ? "" : result.path, moved);
      return true;
    } catch (reason) {
      if (current()) store.showNotice(title, previewError(reason, t), "error");
      return false;
    } finally {
      if (!disposed) busy.set(false);
    }
  }
  function edit(action: Exclude<Mutation["action"], "copy">, path: string, title: string) {
    if (!ready()) return;
    const deleting = action === "delete", renaming = action === "rename";
    const initial = renaming ? path.split("/").at(-1) : "";
    prompt.set({
      title, initial: deleting ? undefined : initial,
      action: deleting || renaming ? title : t("创建", "Create"),
      description: deleting ? t("将永久删除此项目及其所有内容。", "This permanently deletes the item and all its contents.") : undefined,
      details: path || cwd || "",
      onConfirm: name => {
        if (renaming && name === initial) return true;
        return manage({ action, path, name: deleting ? undefined : name }, title);
      },
    });
  }
  function copy(path: string) {
    if (!ready()) return;
    const signature = clipboardFiles().then(files => JSON.stringify(files));
    copied.set({ path, signature });
    store.showNotice(t("已复制", "Copied"), path, "success");
  }
  async function paste(directory: string) {
    if (!ready()) return;
    const source = copied(), title = t("粘贴", "Paste");
    const signature = await source?.signature;
    const files = await clipboardFiles();
    if (!ready() || source !== copied()) return;
    if (source && (!files.length || signature === JSON.stringify(files))) {
      await manage({ action: "copy", path: source.path, directory }, title);
    } else if (files.length) await receive(directory, files);
    else store.showNotice(title, t("剪贴板中没有文件。", "No files on the clipboard."), "warning");
  }
  async function receive(directory: string, uris: string[]) {
    if (!cwd || !ready()) return;
    const title = t("导入文件", "Import files");
    let paths: string[];
    try {
      paths = uris.map(localDropPath);
      if (!paths.length) throw Error("file/path");
    } catch {
      return store.showNotice(title, t("请拖入本机文件或文件夹。", "Drop local files or folders."), "warning");
    }
    busy.set(true);
    try {
      const result = await store.requestAsync<RpcResult<"files/import">>("files/import", { cwd, directory, paths });
      if (!current()) return;
      const { copies, successCount, failedFiles } = result;
      if (copies.length) refresh(copies[0]);
      const detail = t(`已导入 ${successCount} 项`, `Imported ${successCount} ${successCount === 1 ? "item" : "items"}`);
      const failed = failedFiles[0];
      if (failed) {
        const summary = t(`${detail}，${failedFiles.length} 项失败`, `${detail}, ${failedFiles.length} failed`);
        store.showNotice(summary, `${failed.path} · ${previewError(failed.error, t)}`, successCount ? "warning" : "error");
      } else store.showNotice(title, detail, "success");
    } catch (reason) {
      if (current()) store.showNotice(title, previewError(reason, t), "error");
    } finally {
      if (!disposed) busy.set(false);
    }
  }
  function target(directory: () => string) {
    return {
      enter: () => {
        if (canDrop()) hovered.set(directory());
      },
      leave: () => {
        if (hovered() === directory()) hovered.set(null);
      },
      receive: ({ uris = [] }: { uris: string[] }) => {
        hovered.set(null);
        if (!canDrop() || !uris.length) return;
        if (!ssh) return void receive(directory(), uris);
        ssh.upload(directory(), {
          uris,
          reveal: (path) => {
            if (!disposed) refresh(path);
          },
        });
      },
    };
  }
  return { target, hovered, busy, ready, canDrop, prompt, edit, copy, paste, t };
}

type Actions = ReturnType<typeof treeActions>;

function TreeMenu(p: { actions: Actions; directory: string; path?: string }) {
  const { t, edit, copy, paste } = p.actions;
  return <>
    <Action testID="file-create" label={t("新建文件", "New file")} onSelect={() => edit("createFile", p.directory, t("新建文件", "New file"))} />
    <Action testID="folder-create" label={t("新建文件夹", "New folder")} onSelect={() => edit("createDirectory", p.directory, t("新建文件夹", "New folder"))} />
    <If when={p.path}><Action testID="file-copy" label={t("复制", "Copy")} onSelect={() => copy(p.path!)} /></If>
    <Action testID="file-paste" label={t("粘贴", "Paste")} onSelect={() => void paste(p.directory)} />
    <If when={p.path}>
      <Separator />
      <Action testID="file-rename" label={t("重命名", "Rename")} onSelect={() => edit("rename", p.path!, t("重命名", "Rename"))} />
      <Action testID="file-delete" danger label={t("删除", "Delete")} onSelect={() => edit("delete", p.path!, t("删除", "Delete"))} />
    </If>
  </>;
}

function FileRow(p: { entry: TreeEntry; expanded: boolean; search: boolean; drop: Actions }) {
  const directory = () => p.entry.folder ? p.entry.id : parent(p.entry.id);
  const drop = p.drop.target(directory);
  return (
    <ContextMenu
      margin={8}
      disabled={!p.drop.ready()}
      {...menuPopup()}
      trigger={
        <View
          testID={"file-row-" + p.entry.id}
          class={p.drop.hovered() === p.entry.id ? "rounded-[5px] bg-sidebar-accent" : ""}
          onFileDragEnter={drop.enter}
          onFileDragLeave={drop.leave}
          onFileDrop={p.drop.canDrop() ? drop.receive : undefined}
          style={{
            ...row,
            height: 28,
            gap: 5,
            paddingLeft: 5 + p.entry.depth * 13,
            paddingRight: 6,
          }}
        >
          <View style={{ width: 16 }}>
            <If when={p.entry.folder}>
              <Icon name={p.expanded ? "chevron-down" : "chevron"} size={16} tint={colors.muted} />
            </If>
          </View>
          <If when={!p.entry.disabled}>
            <FileGlyph path={p.entry.id} folder={p.entry.folder} expanded={p.expanded} />
          </If>
          <Text style={{ color: colors.text, fontSize: 13, numberOfLines: 1, flexShrink: 1 }}>
            {p.entry.label}
          </Text>
          <If when={p.search && p.entry.id.includes("/")}>
            <PathLabel path={p.entry.id.slice(0, p.entry.id.lastIndexOf("/"))} passive />
          </If>
        </View>
      }
    >
      <TreeMenu
        actions={p.drop}
        directory={directory()}
        path={p.entry.disabled ? undefined : p.entry.id}
      />
    </ContextMenu>
  );
}

function ancestors(path: string) {
  const parts = path.split("/").filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

type TreeFile = FileEntry & { disabled?: boolean };
type Listing = { entries?: TreeFile[]; error?: string; truncated?: boolean };
const sorted = (files: TreeFile[]) =>
  files.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));

export function FileTree(p: {
  model: DetailData;
  copied: Signal<CopiedEntry | null>;
  ssh?: RemoteFiles | null;
  selected: string;
  directory: string;
  open: (path: string) => void;
  relocate: (from: string, to: string | null) => void;
}) {
  const { store, t } = p.model;
  const ssh = p.ssh;
  const cwd = computed(() => {
    if (ssh) return ssh.remote.root;
    const path = store.transcript().cwd;
    if (!path || isSshPath(workspacePath(store)) || !localWorkspace(store, path)) return;
    return path;
  });
  const failure = (e: unknown) => ({
    error: ssh ? describeFailure(e, t) : e instanceof Error ? e.message : String(e),
  });
  async function list(root: string, path: string): Promise<Listing> {
    if (!ssh)
      return {
        entries: sorted(
          await store.requestAsync<FileEntry[]>("files/list", {
            cwd: root,
            path,
            includeIgnored: true,
          }),
        ),
      };
    const { entries, truncated } = await ssh.remote.call("list", { path });
    return {
      truncated,
      entries: sorted(
        entries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          isDir: entry.kind === "dir",
          sizeBytes: entry.size,
          disabled: entry.kind !== "file" && entry.kind !== "dir",
        })),
      ),
    };
  }
  async function find(root: string, query: string): Promise<Listing> {
    if (!ssh)
      return {
        entries: sorted(
          await store.requestAsync<FileEntry[]>("files/search", { cwd: root, query, limit: 100 }),
        ),
      };
    const { paths } = await ssh.remote.call("findFiles", { query });
    return {
      entries: paths.map((path) => ({ name: basename(path), path, isDir: false, sizeBytes: 0 })),
    };
  }
  const revision = signal(0);
  const query = linkedSignal((): string => { cwd(); void p.directory; return ""; });
  const term = computed(() => query().trim());
  const selection = linkedSignal(() => { cwd(); return p.selected || p.directory; });
  const expanded = linkedSignal(() => { cwd(); return ancestors(p.directory); });
  const reveal = linkedSignal(() => { cwd(); return p.directory; });
  let tree: TreeRef | undefined;
  const drop = treeActions(
    p.model,
    p.copied,
    (path, moved) =>
      batch(() => {
        if (moved) {
          p.relocate(moved, path || null);
          expanded.update((open) =>
            open.flatMap((id) => {
              if (!containsPath(moved, id)) return [id];
              return path ? [path + id.slice(moved.length)] : [];
            }),
          );
        }
        const selected = path || (moved ? parent(moved) : "");
        query.set("");
        expanded.update((open) => [...new Set([...open, ...ancestors(parent(selected))])]);
        revision.update((n) => n + 1);
        selection.set(selected);
        reveal.set(selected);
      }),
    ssh,
  );
  const root = drop.target(() => "");

  // Each refresh owns its in-flight requests. A late response cannot enter another workspace's cache.
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const scope = computed(() => ({
    cwd: cwd(),
    revision: ssh?.refresh() ?? revision(),
    requested: new Set<string>(),
  }));
  const cache = linkedSignal(() => { scope(); return new Map<string, Listing>(); });
  effect(() => {
    const owner = scope();
    if (!owner.cwd || term()) return;
    for (const path of ["", ...expanded()]) {
      if (owner.requested.has(path)) continue;
      owner.requested.add(path);
      list(owner.cwd, path)
        .catch(failure)
        .then((result) => {
          if (!disposed && scope() === owner) cache.update((old) => new Map(old).set(path, result));
        });
    }
  });
  const matches = linkedSignal<Listing>(() => { scope(); term(); return {}; });
  effect(() => {
    const root = scope().cwd, text = term();
    if (!root || !text) return;
    let active = true;
    const timer = setTimeout(() => {
      find(root, text)
        .catch(failure)
        .then((result) => {
          if (active) matches.set(result);
        });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  });

  const listing = computed(() => term() ? matches() : cache().get(""));
  const rows = computed(() => {
    const search = !!term(),
      folders = new Set<string>(),
      open = new Set(expanded());
    const available = new Set<string>();
    function nodes(entries: TreeFile[], parent: string, truncated?: boolean): TreeItem[] {
      const items = entries.map((file) => {
        // SSH paths are already relative. Only the local list returns absolute paths.
        const id = ssh
          ? file.path
          : search
            ? file.path.replace(/\\/g, "/")
            : parent
              ? `${parent}/${file.name}`
              : file.name;
        const item: TreeItem = { id, label: file.name, disabled: file.disabled };
        if (!file.disabled) available.add(id);
        if (file.isDir) {
          folders.add(id);
          item.expandable = true;
          if (!search && open.has(id)) {
            const child = cache().get(id);
            item.children = child?.entries?.length
              ? nodes(child.entries, id, child.truncated)
              : [
                  {
                    id: id + "/",
                    disabled: true,
                    label:
                      child?.error ||
                      (child ? t("空目录", "Empty folder") : t("加载中…", "Loading…")),
                  },
                ];
          }
        }
        return item;
      });
      if (truncated)
        items.push({
          id: parent + "/",
          disabled: true,
          label: t("仅列出部分文件", "Listing truncated"),
        });
      return items;
    }
    return { items: nodes(listing()?.entries ?? [], "", listing()?.truncated), folders, available };
  });
  effect(() => {
    const path = reveal();
    if (!path || term() || !rows().available.has(path)) return;
    const timer = setTimeout(() => { tree?.revealItem(path); reveal.set(""); }, 0);
    return () => clearTimeout(timer);
  });
  const activate = (id: string) => {
    if (!rows().available.has(id)) return;
    if (!rows().folders.has(id)) return p.open(id);
    if (term()) {
      query.set(""); expanded.set(ancestors(id)); reveal.set(id);
    }
  };
  const target = () => (rows().available.has(selection()) ? selection() : "");
  const folder = () => rows().folders.has(target());
  const canDownload = () => !!target() && !folder() && !ssh?.busy();
  // The tree can be resized independently of the workspace.
  const treeWidth = signal(0);
  const compact = () => treeWidth() < 228;
  function create(action: "new" | "mkdir" | "upload") {
    const parent = folder() ? target() : dirname(target());
    if (parent && !expanded().includes(parent)) expanded.update((paths) => [...paths, parent]);
    if (action === "upload") ssh?.upload(parent);
    else ssh?.request(action, parent, true);
  }
  const hint = () =>
    listing()?.error ||
    (!listing()?.entries
      ? t("加载中…", "Loading…")
      : term()
        ? t("未找到匹配文件", "No matching files")
        : t("空目录", "Empty folder"));
  return (
    <View
      style={{ flex: 1, minHeight: 0, gap: 5 }}
      onLayout={(e) => treeWidth.set(e.bounds.size.width)}
    >
      <View style={{ ...row, gap: 3, paddingHorizontal: 6, paddingTop: 6 }}>
        <View
          style={{
            ...row,
            gap: 4,
            flex: 1,
            paddingHorizontal: 7,
            backgroundColor: alpha(colors.text, 0.055),
            borderRadius: 7,
          }}
        >
          <Icon name="search" tint={colors.muted} size={14} />
          <Input
            testID={ssh ? "ssh-find-files" : undefined}
            value={query()}
            placeholder={t("搜索文件", "Search files")}
            accessibilityLabel={t("搜索文件", "Search files")}
            onChange={({ value }) => query.set(value)}
            style={{
              ...fieldText({ inWell: true }),
              height: 30,
              fontSize: 13,
              paddingHorizontal: 0,
            }}
          />
          <If when={!!query()}>
            <RoundButton
              label={t("清除搜索", "Clear search")}
              icon="close"
              onPress={() => query.set("")}
              size={22}
              variant="secondary"
            />
          </If>
        </View>
        <Button
          testID={ssh ? "ssh-tree-refresh" : undefined}
          variant="ghost"
          size="small"
          label={t("刷新", "Refresh")}
          busy={drop.busy()}
          onPress={() => (ssh ? ssh.refreshExplorer() : revision.update((n) => n + 1))}
        />
      </View>
      <ContextMenu
        margin={8}
        disabled={!drop.ready()}
        {...menuPopup()}
        trigger={
          <View
            testID="file-tree-drop"
            class={drop.hovered() === "" ? "flex-1 min-h-0 bg-sidebar-accent" : "flex-1 min-h-0"}
            onFileDragEnter={root.enter}
            onFileDragLeave={root.leave}
            onFileDrop={drop.canDrop() ? root.receive : undefined}
          >
            <Tree
              testID={ssh ? "ssh-tree" : undefined}
              ref={(node) => {
                tree = node;
              }}
              accessibilityLabel={t("工作区文件", "Workspace files")}
              style={{ flex: 1 }}
              items={rows().items}
              listStyle={{ paddingHorizontal: 5, paddingBottom: 8 }}
              itemClass="rounded-[5px] hover:bg-hover selected:bg-sidebar-accent focus-visible:outline-1 focus-visible:outline-ring disabled:opacity-60"
              selected={selection() || null}
              onSelectedChange={({ selected }) => selection.set(selected)}
              expanded={term() ? [] : expanded()}
              onExpandedChange={(e) => {
                if (!term()) expanded.set(e.expanded);
              }}
              onItemPress={(e) => {
                if (e.clicks < 2) activate(e.id);
              }}
              onAction={(e) => activate(e.id)}
              empty={<Text style={{ ...note(), margin: 10, userSelect: "text" }}>{hint()}</Text>}
              renderItem={(entry) => (
                <FileRow
                  entry={entry}
                  drop={drop}
                  expanded={!term() && expanded().includes(entry.id)}
                  search={!!term()}
                />
              )}
            />
          </View>
        }
      >
        <TreeMenu actions={drop} directory="" />
      </ContextMenu>
      <If when={ssh && listing()?.entries && (!term() || !!target())}>
        <Toolbar
          accessibilityLabel={t("远程文件操作", "Remote file actions")}
          style={{
            ...row,
            paddingVertical: 5,
            flexWrap: "wrap",
            paddingHorizontal: 6,
            gap: 2,
            borderTopWidth: 0.5,
            borderTopColor: colors.line,
          }}
        >
          <ToolbarGroup style={{ ...row, gap: 2 }}>
            <Button
              size="small"
              variant="ghost"
              testID="ssh-upload"
              label={t("上传", "Upload")}
              accessibilityLabel={t("上传文件", "Upload file")}
              disabled={ssh?.busy()}
              onPress={() => create("upload")}
            />
            <Button
              size="small"
              variant="ghost"
              testID="ssh-download"
              label={t("下载", "Download")}
              accessibilityLabel={t("下载服务器文件", "Download server file")}
              disabled={!canDownload()}
              onPress={() => ssh?.download(target())}
            />
          </ToolbarGroup>
          <View style={{ flex: 1 }} />
          <ToolbarGroup style={{ ...row, gap: 3 }}>
            <If when={!compact()}>
              <Tool
                compact
                name="plus"
                testID="ssh-new-file"
                label={t("新建文件", "New file")}
                disabled={ssh?.busy()}
                onPress={() => create("new")}
              />
              <Tool
                compact
                name="folder-plus"
                testID="ssh-new-folder"
                label={t("新建文件夹", "New folder")}
                disabled={ssh?.busy()}
                onPress={() => create("mkdir")}
              />
            </If>
            <If when={compact() || !!target()}>
              <Menu
                placement="top"
                align="end"
                {...menuPopup({ side: "top" })}
                trigger={
                  <Tool
                    compact
                    name="ellipsis"
                    testID="ssh-tree-actions"
                    label={t("更多文件操作", "More file actions")}
                  />
                }
              >
                <If when={compact()}>
                  <Action
                    testID="ssh-new-file"
                    label={t("新建文件", "New file")}
                    disabled={ssh?.busy()}
                    onSelect={() => create("new")}
                  />
                  <Action
                    testID="ssh-new-folder"
                    label={t("新建文件夹", "New folder")}
                    disabled={ssh?.busy()}
                    onSelect={() => create("mkdir")}
                  />
                </If>
                <If when={target()}>
                  <If when={compact()}>
                    <Separator />
                  </If>
                  <Action
                    testID="ssh-select-root"
                    label={t("选择根目录", "Select root")}
                    onSelect={() => selection.set("")}
                  />
                  <Action
                    testID="ssh-rename"
                    label={t("重命名", "Rename")}
                    disabled={ssh?.busy()}
                    onSelect={() => ssh?.request("rename", target(), folder())}
                  />
                  <Separator />
                  <Action
                    testID="ssh-delete"
                    label={t("删除", "Delete")}
                    danger
                    disabled={ssh?.busy()}
                    onSelect={() => ssh?.request("delete", target(), folder())}
                  />
                </If>
              </Menu>
            </If>
          </ToolbarGroup>
        </Toolbar>
      </If>
      <If when={drop.prompt()}>
        <SidebarDialog store={store} t={t} prompt={drop.prompt()!} close={() => drop.prompt.set(null)} />
      </If>
    </View>
  );
}
