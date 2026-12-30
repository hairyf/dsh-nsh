import {
  cleanup,
  computed,
  effect,
  keymap,
  Scroll,
  type Signal,
  signal,
  Text,
  untracked,
  View,
} from "nsh";
import type { FileTarget } from "../../../components/file-opener";
import type { FilePreview } from "../../../shared/contracts/rpc";
import { previewError } from "../../../shared/file-preview";
import { FileBreadcrumbs } from "../../ui/breadcrumb";
import { createFilePicker, FilePickerDialog, relative } from "../../ui/file-picker";
import { isLocalPickerDevice, localWorkspace } from "../../../shared/workspace-access";
import { unavailable, workspacePicker } from "./workspace-picker";
import { ResizablePanel, ResizablePanelGroup, Toolbar } from "nsh/base";
import { Button, colors, Spinner } from "../../../components/gallery-ui";
import { handleThumb } from "../../../components/gallery-ui/look/workspace";
import { modalOpen } from "../../../components/native/modal-escape";
import { Tool } from "../sessions/controls";
import { activeRemote, isSshPath, workspacePath as projectPath } from "../ssh-workspace/active";
import { dirname, inside } from "../ssh-workspace/buffers";
import type { Remote } from "../ssh-workspace/rpc";
import { createRemoteFiles } from "../ssh-workspace/workbench-state";
import { FileGlyph, FileTree, type CopiedEntry } from "./file-tree";
import { CodePreview } from "./code-preview";
import { ContentSearch } from "./content-search";
import { FileActions } from "./file-actions";
import { DocumentActions, FilePrompt } from "./remote-actions";
import { PreviewContent } from "./preview-content";
import { Empty, note, row, type DetailData } from "../workspace/parts";

type Props = {
  model: DetailData;
  active?: boolean;
  title?: (name: string) => void;
  onQuote?: () => void;
  selection?: Signal<FileTarget | null>;
};

export function Files(p:Props) {
  const { store, t } = p.model;
  const local = computed(() => {
    const cwd = store.transcript().cwd;
    return !!cwd && !isSshPath(projectPath(store)) && localWorkspace(store, cwd);
  });
  // Device switches can reuse both the session id and the workspace path.
  // An offline SSH project must never fall back to its local index directory.
  const sources = computed<{ key: string; remote: Remote | null }[]>(() => {
    const path = projectPath(store),
      scope = store.deviceScope?.();
    if (!isSshPath(path)) {
      const key = JSON.stringify([
        scope,
        store.activeSessionId(),
        path,
        store.draftGeneration(),
        local(),
      ]);
      return [{ key, remote: null }];
    }
    const remote = isLocalPickerDevice(store) ? activeRemote(path) : undefined;
    return remote ? [{ key: JSON.stringify([scope, remote.id]), remote }] : [];
  });
  return (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <Each of={sources()} key={(source) => source.key}>
        {(source) => <WorkspaceFiles {...p} local={local} remote={source().remote} />}
      </Each>
      <If when={!sources().length}>
        <Empty
          icon="folder"
          title={isLocalPickerDevice(store) ? t("连接已断开", "Disconnected") : unavailable(t)}
        />
      </If>
    </View>
  );
}

function WorkspaceFiles(p: Props & { local: () => boolean; remote: Remote | null }) {
  const {store,t}=p.model;
  const { local, remote } = p;
  const picker = createFilePicker(t);
  const root = () => remote?.root ?? store.transcript().cwd;
  const rootName = () =>
    root()?.split(/[\\/]/).filter(Boolean).at(-1) ||
    (remote ? t("根目录", "Root") : t("工作区", "Workspace"));
  const file = signal<(FilePreview & { revision: number }) | null>(null),
    directory = signal("");
  const selection = p.selection ?? signal<FileTarget | null>(null);
  // A preview can unmount the tree. Keep its clipboard with this workspace only.
  const copied = signal<CopiedEntry | null>(null);
  const loading=signal(false),error=signal("");
  const width=signal(0), treeSize=signal(240), requested=signal<boolean|null>(null);
  const narrow=()=>width()<640;
  const show = (name: string) => {
    if (name) {
      if (selection()) selection.set(null);
      directory.set(dirname(name));
    }
    if (width() && narrow()) requested.set(!name);
    p.title?.(name);
  };
  const ssh = remote
    ? createRemoteFiles({
        store,
        remote,
        t,
        show,
        relocate: (path, to) => {
          if (inside(directory(), path))
            directory.set(to ? to + directory().slice(path.length) : dirname(path));
        },
      })
    : null;
  const selected = () => selection()?.name ?? ssh?.current()?.path ?? "";
  const workspacePath = () => {
    const target = selection();
    if (!target) return ssh?.current()?.path ?? "";
    const request = target.request;
    return request && "path" in request ? request.path : "";
  };
  const showTree = () =>
    !!root() &&
    (!selected() || (requested() ?? (!narrow() && !!workspacePath() && (!!ssh || local()))));
  const path = computed(() =>
    selected() && !workspacePath()
      ? [selected()]
      : [rootName(), ...(workspacePath() || directory()).split("/").filter(Boolean)],
  );
  let disposed = false,
    serial = 0;
  cleanup(() => {
    disposed = true;
    serial++;
    p.title?.("");
  });
  const open = (path: string) => {
    if (ssh) return ssh.open(path);
    const cwd = root();
    if (cwd && local() && !disposed)
      selection.set({ name: path, request: { cwd, path, sessionId: store.activeSessionId() ?? undefined } });
  };
  const relocate = (from: string, to: string | null) => {
    const path = workspacePath() || directory();
    if (path !== from && !path.startsWith(from + "/")) return;
    const next = to ? to + path.slice(from.length) : from.split("/").slice(0, -1).join("/");
    if (workspacePath() && to) open(next);
    else {
      directory.set(next);
      if (workspacePath()) selection.set(null);
    }
  };
  async function load(target: FileTarget | null) {
    const key = ++serial, device = store.deviceScope(), generation = store.draftGeneration();
    const current = () => !disposed && key === serial && selection() === target &&
      device === store.deviceScope() && generation === store.draftGeneration();
    file.set(null);
    error.set("");
    // Workspace links use the bound SSH transport. Attachments keep the normal preview route.
    if (ssh && target?.request && "path" in target.request) {
      selection.set(null);
      void ssh.open(target.request.path, "file", target.line);
      return;
    }
    loading.set(!!target);
    if (target) ssh?.browse();
    p.title?.(selected());
    if (!target) return;
    const path = workspacePath();
    directory.set(path.split("/").slice(0, -1).join("/"));
    if (narrow() || !path) requested.set(false);
    try {
      if (!target.request) throw Error("attachment/unavailable");
      const result = await store.requestAsync<FilePreview>("files/preview", target.line ? { ...target.request, source: true } : target.request);
      if (!result?.kind) throw Error(t("无法读取文件", "Could not read file"));
      if (current()) file.set({ ...result, revision: key });
    } catch (e) {
      if (current()) error.set(previewError(e, t));
    } finally {
      if (!disposed && key === serial) loading.set(false);
    }
  }
  effect(() => {
    const target = selection();
    untracked(() => void load(target));
  });
  const choose = async () => {
    const cwd = root(),
      key = serial;
    if (!cwd || disposed || ssh || isSshPath(projectPath(store))) return;
    const options = workspacePicker(
      store,
      t,
      cwd,
      directory(),
      () => !disposed && p.active !== false && key === serial,
    );
    try {
      const [path] = await picker.pick(options);
      if (!path || !options.valid?.()) return;
      const name = relative(cwd, path);
      if (!name) throw Error(t("请选择工作区内的文件", "Choose a file inside this workspace"));
      open(name);
    } catch (reason) {
      if (options.valid?.())
        store.showNotice(
          t("选择文件", "Choose file"),
          reason instanceof Error ? reason.message : String(reason),
          "warning",
        );
    }
  };
  const navigate = (index: number) => {
    if (ssh?.busy() || (selected() && index === path().length - 1)) return;
    directory.set(
      path()
        .slice(1, index + 1)
        .join("/"),
    );
    ssh?.browse();
    ssh?.searching.set(false);
    p.title?.("");
    requested.set(true);
    selection.set(null);
  };
  const search = (enabled: boolean) => {
    ssh?.searching.set(enabled);
    requested.set(true);
  };
  effect(() => {
    if (!ssh || p.active === false || store.overlay() || ssh.prompt()) return;
    return keymap.bind(
      {
        "mod+shift+f": () => {
          if (!modalOpen()) search(true);
        },
      },
      { when: "always", overFocused: true },
    );
  });
  const quote = (text: string) => {
    store.quotedText.update((prev) => [prev, text].filter(Boolean).join("\n\n"));
    p.onQuote?.();
  };
  return (
    <If
      when={root() || selection()}
      else={<Empty icon="folder" title={t("此对话没有工作目录", "No working directory")} />}
    >
      <View
        testID="detail-files"
        style={{ flex: 1, minWidth: 0, minHeight: 0 }}
        onLayout={(e) => width.set(e.bounds.size.width)}
      >
        <Toolbar
          style={{
            ...row,
            gap: 4,
            height: 40,
            paddingHorizontal: 8,
            borderBottomWidth: 0.5,
            borderBottomColor: colors.line,
          }}
        >
          <If when={!!root() && !!selected() && narrow()}>
            <Tool
              compact
              name="back"
              label={t("返回文件树", "Back to tree")}
              onPress={() => navigate(path().length - 2)}
            />
          </If>
          <FileBreadcrumbs
            labels={path()}
            testID="detail-file-path"
            crumbID={(i) => `detail-crumb-${i}`}
            onNavigate={navigate}
            icon={
              <If when={!!selected()}>
                <FileGlyph path={selected()} />
              </If>
            }
          />
          <If when={root() && !ssh}>
            <Tool
              compact
              name="folder-search"
              testID="detail-choose-file"
              label={t("选择文件", "Choose file")}
              onPress={() => void choose()}
            />
          </If>
          <If when={ssh?.busy()}>
            <Spinner size={14} tint={colors.muted} />
          </If>
          <If when={ssh?.docs().length}>
            <DocumentActions s={ssh!} />
          </If>
          <FileActions model={p.model} target={selection()} />
          <If when={ssh}>
            <Tool
              compact
              name="search"
              testID="ssh-search"
              selected={ssh?.searching() && showTree()}
              label={t("搜索文件内容", "Search file contents")}
              onPress={() => search(!showTree() || !ssh?.searching())}
            />
          </If>
          <If when={selected()}>
            <Tool
              compact
              name="rotate-cw"
              testID={ssh?.current() ? "ssh-reload-file" : undefined}
              label={t("重新加载文件", "Reload file")}
              onPress={() => (ssh?.current() ? ssh.reload(ssh.current()!) : void load(selection()))}
            />
          </If>
          <If when={root() && selected()}>
            <Tool
              compact
              name="list-tree"
              selected={showTree()}
              label={t("文件树", "File tree")}
              onPress={() => requested.set(!showTree())}
            />
          </If>
        </Toolbar>
        <If when={ssh && !ssh.prompt() && (ssh.error() || ssh.notice())}>
          <View
            style={{
              ...row,
              paddingHorizontal: 10,
              paddingVertical: 6,
              backgroundColor: colors.inset,
            }}
          >
            <Text
              style={{
                ...note(),
                flex: 1,
                color: ssh?.error() ? colors.warn : colors.muted,
                userSelect: "text",
              }}
            >
              {ssh?.error() || ssh?.notice()}
            </Text>
            <If when={ssh?.canCompare()}>
              <Button
                testID="ssh-compare"
                size="small"
                variant="secondary"
                label={t("对比并合并", "Compare and merge")}
                onPress={ssh!.compare}
              />
            </If>
            <Tool
              compact
              name="close"
              label={t("关闭提示", "Dismiss")}
              onPress={() => {
                ssh?.error.set("");
                ssh?.notice.set("");
              }}
            />
          </View>
        </If>
        <ResizablePanelGroup
          axis="horizontal"
          class="flex-1 min-h-0"
          handleClass="h-full w-1 bg-transparent"
          handleThumbClass={handleThumb}
          handleAccessibilityLabel={t("调整文件树宽度", "Resize file tree")}
        >
          <ResizablePanel visible={!showTree() || !narrow()} minSize={0}>
            <View style={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}>
              <If when={loading()}>
                <View testID="file-preview-loading" class="flex-1 items-center justify-center gap-2">
                  <Spinner size={15} tint={colors.muted} />
                  <Text style={note()}>{t("正在加载文件…", "Loading file…")}</Text>
                </View>
              </If>
              <If when={error()}>
                <Scroll style={{ flex: 1 }} contentStyle={{ alignItems: "center", padding: 14 }}>
                  <Empty icon="file" title={t("无法预览文件", "Could not preview file")} hint={error()} />
                  <Button testID="file-preview-retry" variant="secondary" label={t("重试", "Retry")} onPress={() => void load(selection())} />
                </Scroll>
              </If>
              <If when={!selected()}>
                <Empty icon="code" title={t("选择文件以预览", "Select a file to preview")} />
              </If>
              <If when={ssh?.current() && !selection()}>
                <CodePreview
                  model={p.model}
                  path={selected()}
                  active={p.active !== false && !(narrow() && showTree())}
                  content={ssh?.current()?.text ?? ""}
                  onQuote={quote}
                  ssh={ssh}
                />
              </If>
              <Each of={file() ? [file()!] : []} key={result => result.revision}>{result => <>
                <If when={result().truncated}>
                  <Text style={{ ...note(), padding: 6 }}>
                    {t("文件较大，仅显示部分内容。", "Showing part of this large file.")}
                  </Text>
                </If>
                <PreviewContent model={p.model} path={selected()} file={result()} line={selection()?.line}
                  active={p.active !== false && !(narrow() && showTree())} onQuote={quote} />
              </>}</Each>
            </View>
          </ResizablePanel>
          <ResizablePanel
            visible={showTree()}
            minSize={narrow() ? 0 : 180}
            maxSize={narrow() ? undefined : width() * 0.48}
            size={narrow() ? undefined : Math.min(treeSize(), width() * 0.4)}
            onResize={(e) => {
              if (!narrow()) treeSize.set(e.size);
            }}
          >
            <View
              style={{
                flex: 1,
                borderLeftWidth: narrow() ? 0 : 0.5,
                borderLeftColor: colors.line,
                minWidth: 0,
              }}
            >
              <If when={ssh || local()} else={<Empty icon="folder" title={unavailable(t)} />}>
                <View
                  style={{ flex: 1, minHeight: 0, display: ssh?.searching() ? "none" : "flex" }}
                >
                  <If when={ssh || showTree() || !!workspacePath()}>
                    <FileTree
                      model={p.model}
                      copied={copied}
                      selected={workspacePath()}
                      directory={directory()}
                      open={open}
                      relocate={relocate}
                      ssh={ssh}
                    />
                  </If>
                </View>
                <If when={ssh}>
                  <View
                    style={{ flex: 1, minHeight: 0, display: ssh?.searching() ? "flex" : "none" }}
                  >
                    <ContentSearch
                      s={ssh!}
                      active={p.active !== false && showTree() && !!ssh?.searching()}
                    />
                  </View>
                </If>
              </If>
            </View>
          </ResizablePanel>
        </ResizablePanelGroup>
        <If when={!ssh}>
          <FilePickerDialog picker={picker} />
        </If>
        <If when={ssh?.prompt()}>
          <FilePrompt s={ssh!} active={p.active !== false} />
        </If>
      </View>
    </If>
  );
}
