import { cleanup, computed, effect, Scroll, type ScrollRef, type Signal, signal, Text, untracked, View } from "nsh";
import type { FileTarget } from "../../../components/file-opener";
import type { FilePreview } from "../../../shared/contracts/rpc";
import { previewError } from "../../../shared/file-preview";
import { BreadcrumbItem } from "../../ui/breadcrumb";
import { createFilePicker, FilePickerDialog, relative } from "../../ui/file-picker";
import { localWorkspace } from "../../../shared/workspace-access";
import { unavailable, workspacePicker } from "./workspace-picker";
import { ResizablePanel, ResizablePanelGroup, Toolbar } from "nsh/base";
import { Button, colors, Spinner } from "../../../components/gallery-ui";
import { handleThumb } from "../../../components/gallery-ui/look/workspace";
import { Tool } from "../sessions/controls";
import { FileGlyph, FileTree, type CopiedEntry } from "./file-tree";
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
  const { store } = p.model;
  // Device switches can reuse both the session id and the workspace path.
  const local = computed(() => {
    const cwd = store.transcript().cwd;
    return !!cwd && localWorkspace(store, cwd);
  });
  const source = computed(() => JSON.stringify([store.deviceScope(), store.activeSessionId(), store.transcript().cwd, store.draftGeneration(), local()]));
  return <Each of={[source()]} key={key => key}>{() => <WorkspaceFiles {...p} local={local} />}</Each>;
}

function WorkspaceFiles(p:Props & { local: () => boolean }) {
  const {store,t}=p.model;
  const root=()=>store.transcript().cwd;
  const picker = createFilePicker(t);
  const local = p.local;
  const rootName=()=>root()?.split(/[\\/]/).filter(Boolean).at(-1) || t("工作区","Workspace");
  const file=signal<(FilePreview & { revision: number }) | null>(null), directory=signal("");
  const selection = p.selection ?? signal<FileTarget | null>(null);
  // A preview can unmount the tree. Keep its clipboard with this workspace only.
  const copied = signal<CopiedEntry | null>(null);
  const selected = () => selection()?.name ?? "";
  const workspacePath = () => {
    const request = selection()?.request;
    return request && "path" in request ? request.path : "";
  };
  const loading=signal(false),error=signal("");
  const width=signal(0), treeSize=signal(240), requested=signal<boolean|null>(null);
  const narrow=()=>width()<640;
  const showTree=()=>!!root() && (!selected() || (requested() ?? (!narrow() && !!workspacePath() && local())));
  const path=computed(()=>selected() && !workspacePath() ? [selected()] : [rootName(),...(workspacePath() || directory()).split("/").filter(Boolean)]);
  let disposed=false,serial=0,crumbs:ScrollRef|undefined;
  cleanup(()=>{disposed=true;serial++;});
  const open = (path: string) => {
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
    loading.set(!!target);
    p.title?.(target?.name ?? "");
    if (!target) return;
    const path = workspacePath();
    directory.set(path.split("/").slice(0, -1).join("/"));
    if (narrow() || !path) requested.set(false);
    try {
      if (!target.request) throw Error("attachment/unavailable");
      const result = await store.requestAsync<FilePreview>("files/preview", target.request);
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
    if (!cwd) return;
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
    if (selected() && index === path().length - 1) return;
    directory.set(
      path()
        .slice(1, index + 1)
        .join("/"),
    );
    requested.set(true);
    selection.set(null);
  };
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
          <Scroll
            horizontal
            ref={(node) => {
              crumbs = node;
            }}
            testID="detail-file-path"
            scrollbar={false}
            style={{ flex: 1, minWidth: 0 }}
          >
            <View
              style={{ ...row, gap: 1 }}
              onLayout={() => crumbs?.scrollToEnd({ animated: false })}
            >
              <Each of={path()} key="index">
                {(name, index) => (
                  <BreadcrumbItem
                    testID={`detail-crumb-${index()}`}
                    label={name()}
                    separator={index() > 0}
                    current={index() === path().length - 1}
                    onPress={() => navigate(index())}
                    icon={
                      <If when={!!selected() && index() === path().length - 1}>
                        <FileGlyph path={selected()} />
                      </If>
                    }
                  />
                )}
              </Each>
            </View>
          </Scroll>
          <If when={root()}>
            <Tool
              compact
              name="folder-search"
              testID="detail-choose-file"
              label={t("选择文件", "Choose file")}
              onPress={() => void choose()}
            />
          </If>
          <If when={selected()}>
            <Tool
              compact
              name="rotate-cw"
              label={t("重新加载文件", "Reload file")}
              onPress={() => void load(selection())}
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
        <ResizablePanelGroup
          axis="horizontal"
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
              <Each of={file() ? [file()!] : []} key={result => result.revision}>{result => <>
                <If when={result().truncated}>
                  <Text style={{ ...note(), padding: 6 }}>
                    {t("文件较大，仅显示部分内容。", "Showing part of this large file.")}
                  </Text>
                </If>
                <PreviewContent model={p.model} path={selected()} file={result()}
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
              <If when={showTree() || !!workspacePath()}>
                <If when={local()} else={<Empty icon="folder" title={unavailable(t)} />}>
                  <FileTree
                    model={p.model}
                    copied={copied}
                    selected={workspacePath()}
                    directory={directory()}
                    open={open}
                    relocate={relocate}
                  />
                </If>
              </If>
            </View>
          </ResizablePanel>
        </ResizablePanelGroup>
        <FilePickerDialog picker={picker} />
      </View>
    </If>
  );
}
