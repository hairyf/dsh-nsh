import { Slot } from "../../../inject/slots";
import { computed, effect, keymap, List, type ListRef, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { alpha, Button, colors, Icon, Spinner } from "../../../components/gallery-ui";
import { handleThumb } from "../../../components/gallery-ui/look/workspace";
import { modalEscape, modalOpen } from "../../../components/native/modal-escape";
import { Empty, note, type DetailData } from "../workspace/parts";
import { Tool } from "../sessions/controls";
import { activeRemote, workspacePath } from "../ssh-workspace/active";
import { CommitDialog } from "./commit";
import { Diff } from "./diff";
import { Filename, minus, plus, ReviewToolbar, row, Stats } from "./parts";
import { FindBar, reviewSearch } from "./search";
import { createReview, type ReviewState } from "./state";
import type { ReviewFile } from "./types";

function Navigator(p:{state:ReviewState;go:(path:string)=>void;selected:string}) {
  const s=p.state,t=s.t;
  const groups = computed(() => {
    const files = s.files();
    const changes = t("改动", "Changes");
    if (s.isSession()) return [{ key: "session", label: s.title("session"), files }];
    if (s.ssh && !s.snapshot()?.scoped) return [{ key: "all", label: changes, files }];
    const unknown = files.filter((f) => !f.staged && !f.unstaged);
    return [
      {
        key: "staged",
        label: t("已暂存的改动", "Staged changes"),
        files: files.filter((f) => f.staged),
      },
      {
        key: "unstaged",
        label: s.ssh ? t("未暂存的改动", "Unstaged changes") : changes,
        files: files.filter((f) => f.unstaged),
      },
      ...(unknown.length ? [{ key: "all", label: changes, files: unknown }] : []),
    ].filter((group) => s.scope() === "all" || s.scope() === group.key);
  });
  const status = (file: ReviewFile, group: string) => {
    if (s.ssh && group === "unstaged") return file.status[1];
    return file.status.slice(0, 1).toUpperCase();
  };
  const fileList = (group: () => ReturnType<typeof groups>[number]) => (
    <List
      viewport="parent"
      each={group().files}
      keyExtractor={(f) => f.path}
      estimatedItemSize={32}
    >
      {(file) => (
        <View style={{...row,gap:2,borderRadius:6,backgroundColor:p.selected===file().path?alpha(colors.text,.075):"transparent"}}>
          <NativeButton onPress={()=>p.go(file().path)} accessibilityLabel={file().path} style={{...row,flex:1,minWidth:0,height:32,paddingHorizontal:5,borderRadius:5}}
            hoverStyle={{backgroundColor:alpha(colors.text,.06)}}>
            <Filename path={file().path} />
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color:
                  status(file(), group().key) === "D"
                    ? minus()
                    : status(file(), group().key) === "M"
                      ? colors.warn
                      : plus(),
              }}
            >
              {status(file(), group().key)}
            </Text>
          </NativeButton>
          <If when={s.localGit() && !s.busy()}>
            <Tool compact name={group().key==="staged"?"minus":"plus"} label={group().key==="staged"?t("取消暂存","Unstage"):t("暂存","Stage")}
              onPress={()=>void s.stage(file().path,group().key!=="staged")} />
          </If>
        </View>
      )}
    </List>
  );
  return (
    <Scroll
      style={{
        flex: 1,
        backgroundColor: colors.background,
        borderLeftWidth: 0.5,
        borderLeftColor: colors.line,
      }}
      contentStyle={{ padding: 8, gap: 12 }}
    >
      <Each of={groups()} key={(g) => g.key}>
        {(group) => (
          <View style={{ gap: 2 }}>
            <Text
              style={{ ...note(), padding: 6 }}
            >{`${group().label}  ${group().files.length}`}</Text>
            <If when={!group().files.length}>
              <Text style={{ ...note(), paddingLeft: 6 }}>
                {t("没有文件改动", "No file changes")}
              </Text>
            </If>
            {fileList(group)}
          </View>
        )}
      </Each>
    </Scroll>
  );
}

type ReviewProps = {
  model: DetailData;
  onQuote: () => void;
  active?: boolean;
  state?: ReviewState;
};
export function Review(p: ReviewProps) {
  const key = computed(() => {
    const cwd = workspacePath(p.model.store);
    return JSON.stringify([
      p.model.store.deviceScope(),
      p.model.store.activeSessionId(),
      cwd,
      activeRemote(cwd)?.id,
    ]);
  });
  return (
    <Each of={[key()]} key={(id) => id}>
      {() => <ReviewPane {...p} />}
    </Each>
  );
}

function ReviewPane(p: ReviewProps) {
  const { store, t } = p.model;
  const s = p.state ?? createReview(store, t);
  let running = store.transcript().running,
    visible = p.active !== false;
  effect(() => {
    const next = store.transcript().running,
      showing = p.active !== false;
    const refresh =
      (running && !next) || (showing && !visible && (s.ssh || s.snapshot()?.isRepo === false));
    running = next;
    visible = showing;
    if (refresh && (!s.ssh || showing)) {
      const timer = setTimeout(() => {
        if (!s.busy() && !s.preparation()) void s.load();
      }, 0);
      return () => clearTimeout(timer);
    }
  });
  return (
    <If when={s.snapshot()?.isRepo === false} else={<ReviewContents {...p} state={s} />}>
      <View testID="review-pane" style={{ flex: 1, justifyContent: "center" }}>
        <Empty
          icon="file"
          title={t("当前工作区不在 Git 仓库中", "This workspace is outside a Git repository")}
          hint={t(
            "打开一个 Git 仓库目录后，这里会展示当前工作区的改动。",
            "Open a Git repository to see changes in this workspace.",
          )}
        />
      </View>
    </If>
  );
}

function ReviewContents(p: ReviewProps & { state: ReviewState }) {
  const { store, t } = p.model;
  const s = p.state;
  const width = signal(0),
    navWidth = signal(244),
    customNav = signal<boolean | null>(null),
    selected = signal("");
  const narrow = () => width() < 680;
  const tree = () => customNav() ?? !narrow();
  let list: ListRef | undefined;
  const go = (path: string) => {
    const index = s.files().findIndex((f) => f.path === path);
    if (index < 0) return;
    selected.set(path);
    s.toggle(path, true);
    if (narrow()) customNav.set(false);
    list?.scrollToIndex({ index, viewPosition: 0, animated: false });
  };
  const find = reviewSearch(s, go, () => p.active !== false);
  effect(() => {
    if (s.ssh && p.active !== false) s.loadDiffs(!!find.query());
  });
  const findOpen = () => find.open.set(!find.open());
  modalEscape(
    () => p.active !== false && find.open(),
    () => find.open.set(false),
    true,
  );
  effect(() => {
    if (p.active === false || s.preparation()) return;
    return keymap.bind(
      {
        "mod+f": () => {
          if (!modalOpen() || find.open()) find.open.set(true);
        },
      },
      { when: "always" },
    );
  });
  const quote = (text: string) => {
    store.quotedText.update((previous) => [previous, text].filter(Boolean).join("\n\n"));
    p.onQuote();
  };
  const reveal = (file: ReviewFile, y: number) => {
    if (find.current()?.path !== file.path) return;
    const index = s.files().indexOf(file);
    if (index >= 0)
      list?.scrollToIndex({
        index,
        viewPosition: 0,
        viewOffset: -Math.max(0, y - 40),
        animated: false,
      });
  };
  return (
    <View
      testID="review-pane"
      style={{ flex: 1, minHeight: 0, minWidth: 0 }}
      onLayout={(e) => width.set(e.bounds.size.width)}
    >
      <Slot name="forge.changes.toolbar" store={store} owner={{ state: s }} />
      <Slot name="forge.change-request.card.actions" store={store} owner={{ state: s }} />
      <ReviewToolbar
        state={s}
        searching={find.open()}
        find={findOpen}
        tree={tree()}
        toggleTree={() => customNav.set(!tree())}
      />
      <If when={find.open()}>
        <FindBar state={s} search={find} />
      </If>
      <If when={s.busy() || s.error() || s.notice()}>
        <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 6, flexWrap: "wrap" }}>
          <If when={s.busy()}>
            <Spinner size={14} tint={colors.muted} />
          </If>
          <Text style={{ ...note(), flex: 1, userSelect: "text", numberOfLines: 4 }}>
            {s.busy() ? t("正在处理…", "Working…") : s.error() || s.notice()}
          </Text>
          <If when={!!s.error() && !s.busy()}>
            <Button
              variant="secondary"
              size="small"
              label={t("重试", "Retry")}
              onPress={() => void s.load(s.isSession() ? "all" : s.scope())}
            />
          </If>
        </View>
      </If>
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <ResizablePanelGroup
          axis="horizontal"
          handleClass="h-full w-1 bg-transparent"
          handleThumbClass={handleThumb}
          handleAccessibilityLabel={t("调整文件列表宽度", "Resize file list")}
        >
          <ResizablePanel minSize={0}>
            <List
              ref={(r) => {
                list = r;
              }}
              each={s.files()}
              keyExtractor={(file) => file.path}
              estimatedItemSize={36}
              style={{ flex: 1 }}
              keyboardShouldPersistTaps="handled"
              empty={
                <If when={!s.busy()}>
                  <Empty
                    icon="diff"
                    title={
                      s.error()
                        ? t("无法读取改动", "Changes unavailable")
                        : t("没有改动", "No changes")
                    }
                    hint={
                      s.isSession()
                        ? t(
                            "仅显示会话记录中的编辑，终端改动请查看「未提交」。",
                            "For shell edits, switch to Uncommitted.",
                          )
                        : s.snapshot()?.branch
                    }
                  />
                </If>
              }
            >
              {(file) => {
                const path = () => file().path;
                const expanded = () => s.expanded().has(path());
                const noteCount = () =>
                  file().parts
                    ? s.notes(path(), "staged").length + s.notes(path(), "unstaged").length
                    : s.notes(path(), file().patchScope).length;
                return (
                  <View style={{ minWidth: 0 }}>
                    <NativeButton
                      testID={"review-file-" + path()}
                      onPress={() => {
                        selected.set(path());
                        s.toggle(path());
                      }}
                      accessibilityLabel={path()}
                      style={{
                        ...row,
                        height: 35,
                        paddingHorizontal: 11,
                        borderBottomWidth: 0.5,
                        borderBottomColor: colors.line,
                        backgroundColor: alpha(colors.text, selected() === path() ? 0.065 : 0.025),
                      }}
                      hoverStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
                    >
                      <Filename path={path()} />
                      <If when={noteCount()}>
                        <Text style={note()}>{`● ${noteCount()}`}</Text>
                      </If>
                      <If when={s.showStats(file())}>
                        <Stats added={file().added} removed={file().removed} />
                      </If>
                      <Icon
                        name={expanded() ? "chevron-down" : "chevron"}
                        size={16}
                        tint={colors.muted}
                      />
                    </NativeButton>
                    <Slot
                      name="forge.changes.file.menu"
                      store={store}
                      owner={{ file: file(), path: path() }}
                    />
                    <Slot
                      name="deliverables.review.file.actions"
                      store={store}
                      owner={{ file: file(), path: path() }}
                    />
                    <If when={expanded()}>
                      <If
                        when={!file().pending && !file().problem}
                        else={
                          <Text style={{ ...note(), padding: 14 }}>
                            {file().problem || t("正在读取差异…", "Loading diff…")}
                          </Text>
                        }
                      >
                        <Each of={file().parts ?? [file()]} key="index">
                          {(part) => {
                            const scope = () => part().patchScope ?? s.scope();
                            return (
                              <View>
                                <If when={part().patchScope && s.scope() === "all"}>
                                  <Text style={{ ...note(), padding: 8 }}>{s.title(scope())}</Text>
                                </If>
                                <Diff
                                  store={store}
                                  enabled={p.active !== false && !s.preparation()}
                                  file={part()}
                                  t={t}
                                  split={s.split()}
                                  query={find.query()}
                                  match={
                                    find.current()?.file === part() ? find.current()!.local : -1
                                  }
                                  comments={s.notes(path(), scope())}
                                  onComment={(item) =>
                                    store.addDraftComment({ ...item, scope: scope() })
                                  }
                                  onRemove={store.removeDraftComment}
                                  onQuote={quote}
                                  reveal={(y) => reveal(file(), y)}
                                  loadContext={
                                    s.localGit()
                                      ? (start, end) => s.context(path(), start, end)
                                      : undefined
                                  }
                                />
                              </View>
                            );
                          }}
                        </Each>
                      </If>
                      <If when={file().parts && file().truncated}>
                        <Text style={{ ...note(), padding: 10 }}>
                          {t(
                            "差异过大，仅显示部分内容。",
                            "Large diff. Only part of this file is shown.",
                          )}
                        </Text>
                      </If>
                    </If>
                  </View>
                );
              }}
            </List>
          </ResizablePanel>
          <ResizablePanel
            visible={tree() && !narrow()}
            minSize={185}
            maxSize={Math.max(185, width() * 0.48)}
            size={Math.min(navWidth(), Math.max(185, width() * 0.42))}
            onResize={(e) => navWidth.set(e.size)}
          >
            <If when={tree() && !narrow()}>
              <Navigator state={s} go={go} selected={selected()} />
            </If>
          </ResizablePanel>
        </ResizablePanelGroup>
        <If when={tree() && narrow()}>
          <View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              backgroundColor: colors.background,
            }}
          >
            <Navigator state={s} go={go} selected={selected()} />
          </View>
        </If>
      </View>
      <Slot name="forge.review.conversation" store={store} owner={{ state: s, path: selected() }} />
      <If when={s.preparation()}>
        <CommitDialog state={s} />
      </If>
    </View>
  );
}
