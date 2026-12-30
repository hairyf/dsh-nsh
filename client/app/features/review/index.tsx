import { computed, effect, keymap, List, type ListRef, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Menu, ResizablePanel, ResizablePanelGroup } from "nsh/base";
import {
  alpha,
  Button,
  colors,
  Icon,
  isDark,
  menuPopup,
  Spinner,
} from "../../../components/gallery-ui";
import { handleThumb } from "../../../components/gallery-ui/look/workspace";
import { modalEscape, modalOpen } from "../../../components/native/modal-escape";
import { Empty, note, type DetailData } from "../workspace/parts";
import { Action, rowHeight, Tool } from "../sessions/controls";
import { activeRemote, workspacePath } from "../ssh-workspace/active";
import { CommitDialog, GitConfirmation } from "./commit";
import { Diff } from "./diff";
import { Filename, minus, plus, ReviewToolbar, row, Stats } from "./parts";
import { FindBar, reviewSearch } from "./search";
import { createReview, type ReviewState } from "./state";
import type { ReviewFile } from "./types";

function Navigator(p:{state:ReviewState;go:(path:string)=>void;selected:string}) {
  const s=p.state,t=s.t;
  const status = (file: ReviewFile, group: string) =>
    (group === "staged" ? file.indexStatus : file.worktreeStatus) ?? file.status;
  const groups = computed(() => {
    const files = s.files();
    if (s.isSession()) return [{ key: "session", label: s.title("session"), files }];
    if (s.ssh && !s.snapshot()?.fingerprint)
      return [{ key: "all", label: t("改动", "Changes"), files }];
    return [
      {
        key: "staged",
        label: t("已暂存的改动", "Staged changes"),
        files: files.filter((f) => f.staged),
      },
      {
        key: "unstaged",
        label: t("未暂存的改动", "Unstaged changes"),
        files: files.filter((f) => f.unstaged),
      },
    ].filter((group) => s.scope() === "all" || s.scope() === group.key);
  });
  const fileList = (group: () => ReturnType<typeof groups>[number]) => (
    <List
      viewport="parent"
      each={group().files}
      keyExtractor={(f) => f.path}
      estimatedItemSize={rowHeight}
    >
      {(file) => (
        <View
          style={{
            ...row,
            gap: 4,
            borderRadius: 6,
            backgroundColor: p.selected === file().path ? alpha(colors.text, 0.075) : "transparent",
          }}
        >
          <NativeButton
            onPress={() => p.go(file().path)}
            accessibilityLabel={file().path}
            style={{
              ...row,
              flex: 1,
              minWidth: 0,
              height: rowHeight,
              paddingHorizontal: 5,
              borderRadius: 5,
            }}
            hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
          >
            <Filename path={file().path} />
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color:
                  status(file(), group().key) === "D"
                    ? minus()
                    : status(file(), group().key) === "M"
                      ? isDark()
                        ? "#d89c34"
                        : "#885900"
                      : plus(),
              }}
            >
              {status(file(), group().key).slice(0, 1).toUpperCase()}
            </Text>
          </NativeButton>
          <If when={s.remoteGit() && group().key === "unstaged" && file().discardable}>
            <Tool
              name="undo"
              renderIcon={({ size }) => <Icon name="undo" size={size} tint={minus()} />}
              label={t("撤销未暂存的改动", "Discard unstaged changes")}
              testID={"review-discard-" + file().path}
              disabled={s.busy()}
              onPress={() => s.discard(file())}
            />
          </If>
          <If when={s.localGit() || (s.remoteGit() && !file().unsupported)}>
            <Tool
              name={group().key === "staged" ? "minus" : "plus"}
              testID={
                (group().key === "staged" ? "review-unstage-" : "review-stage-") + file().path
              }
              disabled={s.busy()}
              label={group().key === "staged" ? t("取消暂存", "Unstage") : t("暂存", "Stage")}
              onPress={() => void s.stage(file().path, group().key !== "staged")}
            />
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
      p.model.store.deviceScope?.(),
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
  const {store,t}=p.model;
  const s=p.state ?? createReview(store,t);
  const width=signal(0), navWidth=signal(244), customNav=signal<boolean|null>(null), selected=signal("");
  const narrow=()=>width()<680;
  const tree=()=>customNav() ?? !narrow();
  let list:ListRef|undefined;
  const go=(path:string)=>{
    const index=s.files().findIndex(f=>f.path===path);
    if(index<0)return;
    selected.set(path);
    s.toggle(path,true);
    if(narrow())customNav.set(false);
    list?.scrollToIndex({index,viewPosition:0,animated:false});
  };
  let running = store.transcript().running,
    visible = p.active !== false;
  effect(() => {
    const next = store.transcript().running,
      showing = p.active !== false;
    const refresh = (running && !next) || (s.ssh && showing && !visible);
    running = next;
    visible = showing;
    if (refresh && (!s.ssh || showing)) {
      const timer = setTimeout(() => {
        if (!s.busy() && !s.preparation()) void s.load();
      }, 0);
      return () => clearTimeout(timer);
    }
  });
  const find = reviewSearch(s, go, () => p.active !== false);
  effect(() => {
    if (s.ssh && p.active !== false) s.loadDiffs(!!find.query());
  });
  const findOpen=()=>find.open.set(!find.open());
  modalEscape(()=>p.active!==false && find.open(),()=>find.open.set(false),true);
  effect(()=>{
    if (p.active === false || s.preparation() || s.confirmation()) return;
    return keymap.bind({"mod+f":()=>{if(!modalOpen() || find.open())find.open.set(true);}}, {when:"always"});
  });
  const quote=(text:string)=>{
    store.quotedText.update(previous=>[previous,text].filter(Boolean).join("\n\n"));
    p.onQuote();
  };
  const reveal=(file:ReviewFile,y:number)=>{
    if(find.current()?.path!==file.path)return;
    const index=s.files().indexOf(file);
    if(index>=0)list?.scrollToIndex({index,viewPosition:0,viewOffset:-Math.max(0,y-40),animated:false});
  };
  return <View testID="review-pane" style={{flex:1,minHeight:0,minWidth:0}} onLayout={e=>width.set(e.bounds.size.width)}>
    <ReviewToolbar state={s} searching={find.open()} find={findOpen} tree={tree()} toggleTree={()=>customNav.set(!tree())} />
    <If when={find.open()}><FindBar state={s} search={find} /></If>
    <If when={s.busy() || s.error() || s.notice()}>
      <View style={{...row,paddingHorizontal:12,paddingVertical:6,flexWrap:"wrap"}}>
        <If when={s.busy()}><Spinner size={14} tint={colors.muted} /></If>
        <Text style={{...note(),flex:1,userSelect:"text",numberOfLines:4}}>{s.busy()?t("正在处理…","Working…"):s.error() || s.notice()}</Text>
          <If when={!!s.error() && !s.busy()}>
            <Button
              variant="secondary"
              size="small"
              label={s.ssh && s.snapshot() ? t("刷新改动", "Refresh changes") : t("重试", "Retry")}
              onPress={() => void s.load(s.isSession() ? "all" : s.scope())}
            />
          </If>
      </View>
    </If>
    <View style={{flex:1,minWidth:0,minHeight:0}}>
      <ResizablePanelGroup axis="horizontal" handleClass="h-full w-1 bg-transparent" handleThumbClass={handleThumb} handleAccessibilityLabel={t("调整文件列表宽度","Resize file list")}>
        <ResizablePanel minSize={0}>
            <List
              ref={(r) => {
                list = r;
              }}
              each={s.files()}
              keyExtractor={(file) => file.path}
              estimatedItemSize={36}
              style={{ flex: 1, minWidth: 0, minHeight: 0 }}
              keyboardShouldPersistTaps="handled"
              empty={
                <If when={!s.busy()}>
                  <Empty
                    icon="diff"
                    title={
                      s.error()
                        ? t("无法读取改动", "Changes unavailable")
                        : s.snapshot()?.isRepo === false
                          ? t("未检测到 Git 仓库", "No Git repository found")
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
                    : s.notes(path()).length;
                return (
                  <View style={{ minWidth: 0 }}>
                    <View
                      style={{
                        ...row,
                        gap: 0,
                        minWidth: 0,
                        borderBottomWidth: 0.5,
                        borderBottomColor: colors.line,
                        backgroundColor: alpha(colors.text, selected() === path() ? 0.065 : 0.025),
                      }}
                    >
                      <NativeButton
                        testID={"review-file-" + path()}
                        onPress={() => {
                          selected.set(path());
                          s.toggle(path());
                        }}
                        accessibilityLabel={path()}
                        style={{
                          ...row,
                          flex: 1,
                          minWidth: 0,
                          height: Math.max(35, rowHeight),
                          paddingHorizontal: 11,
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
                      <If when={s.remoteGit() && !tree() && !file().unsupported}>
                        <Menu
                          {...menuPopup()}
                          align="end"
                          trigger={
                            <Tool
                              name="ellipsis"
                              testID={"review-actions-" + path()}
                              label={t("文件操作", "File actions")}
                              disabled={s.busy()}
                            />
                          }
                        >
                          <If when={file().unstaged && s.scope() !== "staged"}>
                            <Action
                              label={t("暂存", "Stage")}
                              onSelect={() => void s.stage(path(), true)}
                            />
                          </If>
                          <If when={file().staged && s.scope() !== "unstaged"}>
                            <Action
                              label={t("取消暂存", "Unstage")}
                              onSelect={() => void s.stage(path(), false)}
                            />
                          </If>
                          <If when={file().discardable && s.scope() !== "staged"}>
                            <Action
                              danger
                              label={t("撤销未暂存的改动…", "Discard unstaged changes…")}
                              onSelect={() => s.discard(file())}
                            />
                          </If>
                        </Menu>
                      </If>
                    </View>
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
                            const scope = () =>
                              file().parts
                                ? part() === file().parts![0]
                                  ? "staged"
                                  : "unstaged"
                                : s.scope();
                            return (
                              <View>
                                <If when={file().parts}>
                                  <Text style={{ ...note(), padding: 8 }}>{s.title(scope())}</Text>
                                </If>
                                <Diff
                                  enabled={
                                    p.active !== false && !s.preparation() && !s.confirmation()
                                  }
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
        <ResizablePanel visible={tree() && !narrow()} minSize={185} maxSize={Math.max(185,width()*.48)} size={Math.min(navWidth(),Math.max(185,width()*.42))} onResize={e=>navWidth.set(e.size)}>
          <If when={tree() && !narrow()}><Navigator state={s} go={go} selected={selected()} /></If>
        </ResizablePanel>
      </ResizablePanelGroup>
      <If when={tree() && narrow()}>
        <View style={{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:colors.background}}><Navigator state={s} go={go} selected={selected()} /></View>
      </If>
    </View>
      <If when={s.preparation()}>
        <CommitDialog state={s} active={p.active !== false} />
      </If>
      <If when={s.confirmation()}>
        <GitConfirmation state={s} active={p.active !== false} />
      </If>
  </View>;
}
