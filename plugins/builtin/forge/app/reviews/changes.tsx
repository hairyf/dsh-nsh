import { computed, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Input, Menu, MenuItem } from "nsh/base";
import { Action, Tool } from "../../../../../client/app/features/sessions/controls";
import { Diff } from "../../../../../client/app/features/review/diff";
import type { ReviewComment } from "../../../../../client/app/features/review/types";
import { Filename, Stats } from "../../../../../client/app/features/review/parts";
import {
  Button,
  buttonGlyph,
  buttonLabel,
  buttonLook,
  dialogText,
  DisclosureChevron,
  disclosureTriggerLook,
  Icon,
  inputLook,
  menuItemGlyph,
  menuItemLabel,
  menuItemLook,
  menuItemNote,
  MenuLabel,
  menuPopup,
  sectionSurface,
} from "../../../../../client/components/gallery-ui";
import {
  ago,
  asReviewFile,
  consecutive,
  type Changes,
  type CommitList,
  type CommitRange,
  type ReviewData,
} from "./model";
import { read, type Actions } from "./remote";
import { Discussion, lineComment, SubmitReview, type Draft, type ReviewDrafts } from "./review";

type Viewed = { headSha: string; files: Record<string, string> };
const layers = ["all", "interface", "implementation", "test"] as const;
const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;

export function ChangesView(props: {
  actions: Actions;
  headSha: string;
  revision: number;
  commit: CommitRange | null;
  select: (range: CommitRange | null) => void;
  quote: (text: string) => void;
  active: boolean;
  drafts: ReviewDrafts;
  scroll: (top: number, content: number, height: number) => void;
}) {
  const { t, run, call, busy, copy, open } = props.actions;
  const picker = { size: "small" } as const;
  const split = signal(false);
  const search = signal("");
  const searching = signal(false);
  const hidden = signal<string[]>([]);
  const hideViewed = signal(false);
  const hideTests = signal(false);
  const layer = signal<(typeof layers)[number]>("all");
  const layerNames = () => ({
    all: t("全部", "All"),
    interface: t("接口", "Interface"),
    implementation: t("实现", "Implementation"),
    test: t("测试", "Tests"),
  });
  const { lines: drafts, viewed: localViewed } = props.drafts;
  const head = computed(() => props.headSha);
  const revision = computed(() => props.revision);
  const commit = computed(() => props.commit);
  const commits = read(() => {
    head();
    return call<CommitList | null>("reviewCommits");
  });
  const menuOpen = signal(false);
  const rejected = signal(false);
  let anchor = "";
  let shift = false;
  const selected = () => {
    const range = commit();
    if (!range) return t("全部提交", "All commits");
    if (range.from === range.to) return range.to.slice(0, 7);
    return range.from.slice(0, 7) + "…" + range.to.slice(0, 7);
  };
  const entries = computed(() =>
    commits.data()?.headSha === head() ? commits.data()!.commits : [],
  );
  const included = computed(() => {
    const order = entries().map((item) => item.sha);
    const range = commit();
    if (!range || !order.includes(range.from)) return new Set<string>();
    return new Set(order.slice(order.indexOf(range.from), order.indexOf(range.to) + 1));
  });
  function pick(sha: string) {
    const current = commit();
    const held = current?.from === current?.to ? current?.from : anchor;
    const first = shift && held ? held : sha;
    shift = false;
    const next = consecutive(entries(), first, sha);
    if (!next) {
      rejected.set(true);
      return;
    }
    anchor = first;
    menuOpen.set(false);
    props.select(next);
  }
  const diff = read(() => {
    head();
    return call<Changes>("reviewDiff", { commits: commit() });
  });
  const reviews = read(() => {
    revision();
    return call<ReviewData>("reviewThreads", { headSha: head(), fresh: true });
  });
  const viewed = read(() => {
    revision();
    return !commit()
      ? call<Viewed | null>("reviewViewed", { headSha: head(), fresh: true })
      : undefined;
  });
  const files = computed(
    () => diff.data()?.files.map((file) => ({ source: file, file: asReviewFile(file) })) ?? [],
  );
  const current = () =>
    !diff.loading() && !diff.error() && diff.data()?.headSha === (commit()?.to || head());
  const data = () => (!commit() && reviews.data()?.headSha === head() ? reviews.data() : undefined);
  const local = () => !!commit() || viewed.data() === null;
  const canMark = () =>
    current() && (local() || (!viewed.loading() && viewed.data()?.headSha === head()));
  const key = (path: string) => JSON.stringify([commit() || head(), path]);
  const marked = (path: string) =>
    canMark() && (local() ? localViewed().has(key(path)) : viewed.data()?.files[path] === "viewed");
  const shown = computed(() =>
    files().filter(({ source }) => {
      if (hideTests() && source.layer === "test") return false;
      if (layer() !== "all" && source.layer !== layer()) return false;
      if (hideViewed() && marked(source.path)) return false;
      return !search() || source.path.toLowerCase().includes(search().toLowerCase());
    }),
  );
  const toggle = async (path: string) => {
    if (!canMark()) return;
    if (local()) {
      const next = new Set(localViewed());
      const id = key(path);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localViewed.set(next);
      return;
    }
    if (await run("reviewSetViewed", { request: { path, headSha: head(), viewed: !marked(path) } }))
      viewed.retry();
  };
  const collapse = (path: string) =>
    hidden.update((paths) =>
      paths.includes(path) ? paths.filter((item) => item !== path) : [...paths, path],
    );
  const refresh = () => {
    diff.retry();
    reviews.retry();
    viewed.retry();
    commits.retry();
  };
  const complete = () => {
    drafts.set([]);
    reviews.retry();
  };
  const loadContext = async (path: string, first: number, end: number) => {
    const content = await call<string>("reviewText", { path, commit: commit()?.to || head() });
    return content.split(/\r?\n/).slice(first - 1, end);
  };
  const remove = (item: ReviewComment) =>
    drafts.update((items) => items.filter((other) => other !== item));
  async function queue(item: Draft) {
    if (!data()?.viewerCanReview || !current() || busy()) {
      drafts.update((items) => [...items, item]);
      props.actions.store.showNotice(
        t("已保留评论草稿", "Comment saved as a draft"),
        t("在全部提交视图中检查草稿。", "Review the draft in the all-commits view."),
        "warning",
      );
      return;
    }
    if (data()?.pendingReview) {
      if (
        await run("reviewThreadWrite", {
          write: { kind: "add-pending", headSha: item.headSha, comment: lineComment(item) },
        })
      ) {
        reviews.retry();
        return;
      }
    }
    drafts.update((items) => [...items, item]);
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ ...row, padding: 8, flexWrap: "wrap" }}>
        <If when={!!commit() || commits.data() !== null}>
          <Menu
            margin={8}
            offset={4}
            {...menuPopup({ minWidth: 290 })}
            open={props.active && menuOpen()}
            onOpenChange={({ open }) => {
              menuOpen.set(open);
              rejected.set(false);
              shift = false;
            }}
            trigger={
              <NativeButton testID="forge-commit-picker" {...buttonLook("secondary", picker)}>
                <Text style={buttonLabel("secondary", picker)}>{selected()}</Text>
                <Icon name="chevron-down" {...buttonGlyph("secondary", picker)} />
              </NativeButton>
            }
          >
            <If when={commits.loading()}>
              <MenuLabel text={t("正在读取提交…", "Loading commits…")} />
            </If>
            <If when={!!commits.error()}>
              <MenuLabel text={t("无法读取提交", "Could not load commits")} />
              <MenuItem closeOnSelect={false} {...menuItemLook()} onSelect={commits.retry}>
                <Text style={menuItemLabel()}>{t("重试", "Retry")}</Text>
              </MenuItem>
            </If>
            <If when={!commits.loading() && !commits.error()}>
              <Action
                label={t("全部提交", "All commits")}
                checked={!commit()}
                onSelect={() => {
                  anchor = "";
                  props.select(null);
                }}
              />
              <If when={entries().length > 1}>
                <MenuLabel
                  text={t(
                    "按住 Shift 选择连续多个提交",
                    "Hold Shift to select consecutive commits",
                  )}
                />
              </If>
              <Each of={entries()} key={(entry) => entry.sha}>
                {(entry) => (
                  <MenuItem
                    testID={"forge-commit-" + entry().sha}
                    {...menuItemLook()}
                    closeOnSelect={false}
                    checked={included().has(entry().sha)}
                    onMouseMove={(event) => {
                      shift = event.modifiers.shift;
                    }}
                    onMouseUp={(event) => {
                      shift = event.modifiers.shift;
                    }}
                    onSelect={() => pick(entry().sha)}
                  >
                    <Text style={menuItemNote()}>{entry().sha.slice(0, 7)}</Text>
                    <Text style={{ ...menuItemLabel(), flex: 1, minWidth: 0 }}>
                      {entry().title}
                    </Text>
                    <Text style={menuItemNote()}>{ago(entry().authoredAt, Date.now(), t)}</Text>
                    <If when={included().has(entry().sha)}>
                      <Icon name="check" {...menuItemGlyph()} />
                    </If>
                  </MenuItem>
                )}
              </Each>
              <If when={commits.data()?.truncated}>
                <MenuLabel
                  text={t(
                    `只列出了最早的 ${entries().length} 个提交`,
                    `Only the earliest ${entries().length} commits are listed`,
                  )}
                />
              </If>
              <If when={rejected()}>
                <MenuLabel
                  text={t("这些提交不在同一条提交链上", "These commits do not form one chain")}
                />
              </If>
            </If>
          </Menu>
        </If>
        <Text style={{ ...dialogText(), flex: 1 }}>
          {t(`${shown().length} 个文件`, `${shown().length} files`)}
        </Text>
        <Tool
          name="search"
          label={t("搜索文件", "Search files")}
          selected={searching()}
          onPress={() => {
            searching.update((old) => !old);
            search.set("");
          }}
        />
        <Menu
          align="end"
          margin={8}
          {...menuPopup()}
          trigger={<Tool name="sliders" label={t("视图选项", "View options")} />}
        >
          <Action
            label={t("统一视图", "Unified")}
            checked={!split()}
            onSelect={() => split.set(false)}
          />
          <Action
            label={t("并排视图", "Split")}
            checked={split()}
            onSelect={() => split.set(true)}
          />
          <Action
            label={t("隐藏测试文件", "Hide test files")}
            checked={hideTests()}
            onSelect={() => {
              if (layer() === "test") layer.set("all");
              hideTests.update((old) => !old);
            }}
          />
          <If when={canMark()}>
            <Action
              label={t("隐藏已查看的文件", "Hide viewed files")}
              checked={hideViewed()}
              onSelect={() => hideViewed.update((old) => !old)}
            />
          </If>
          <Action
            label={t("全部折叠", "Collapse all")}
            onSelect={() => hidden.set(files().map((entry) => entry.file.path))}
          />
          <Action label={t("全部展开", "Expand all")} onSelect={() => hidden.set([])} />
        </Menu>
        <Menu
          align="end"
          margin={8}
          {...menuPopup()}
          trigger={
            <Tool
              testID="forge-layer"
              name="layers"
              selected={layer() !== "all"}
              label={t("分层透镜", "Layer lens") + " · " + layerNames()[layer()]}
            />
          }
        >
          <Each of={layers}>
            {(value) => (
              <Action
                label={layerNames()[value()]}
                checked={layer() === value()}
                disabled={hideTests() && value() === "test"}
                onSelect={() => layer.set(value())}
              />
            )}
          </Each>
        </Menu>
        <Tool name="reload" label={t("刷新", "Refresh")} onPress={refresh} />
        <If when={!!data() && (data()?.viewerCanReview || !!drafts().length) && !commit()}>
          <SubmitReview
            actions={props.actions}
            data={data()!}
            drafts={props.drafts}
            headSha={head()}
            done={complete}
            remove={remove}
          />
        </If>
      </View>
      <If when={searching()}>
        <Input
          {...inputLook()}
          autoFocus
          placeholder={t("搜索文件", "Search files")}
          value={search()}
          onChange={({ value }) => search.set(value)}
        />
      </If>
      <Scroll
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1 }}
        contentStyle={{ gap: 10, padding: 10 }}
        onScroll={(e) => {
          if (props.active) props.scroll(e.offset.y, e.contentSize.height, e.size.height);
        }}
      >
        <If when={diff.loading()}>
          <Text style={dialogText()}>{t("正在读取变更…", "Reading changes…")}</Text>
        </If>
        <If
          when={
            !!diff.error() ||
            !!reviews.error() ||
            !!viewed.error() ||
            (!diff.loading() && !current())
          }
        >
          <Text style={dialogText()}>
            {diff.error() ||
              reviews.error() ||
              viewed.error() ||
              t("提交已更新，请刷新。", "The commit changed. Refresh to try again.")}
          </Text>
          <Button label={t("重试", "Retry")} size="small" variant="secondary" onPress={refresh} />
        </If>
        <If when={current() && !shown().length}>
          <Text style={dialogText()}>{t("没有可显示的变更", "No changes to show")}</Text>
        </If>
        <Each of={current() ? shown() : []} key={(entry) => entry.file.path}>
          {(entry) => {
            const path = () => entry().file.path;
            const collapsed = () => hidden().includes(path());
            const link = () => diff.data()?.fileUrls[path()];
            return (
              <View style={{ ...sectionSurface(), overflow: "hidden" }}>
                <View style={{ ...row, paddingHorizontal: 6 }}>
                  <NativeButton
                    accessibilityLabel={path()}
                    onPress={() => collapse(path())}
                    {...disclosureTriggerLook({
                      first: true,
                      style: { marginHorizontal: 0, flex: 1, minWidth: 0 },
                    })}
                  >
                    <DisclosureChevron open={!collapsed()} />
                    <Filename path={path()} />
                    <Stats added={entry().file.added} removed={entry().file.removed} />
                  </NativeButton>
                  <If when={canMark()}>
                    <Tool
                      name={marked(path()) ? "check-circle" : "checkbox"}
                      label={t("已查看", "Viewed")}
                      selected={marked(path())}
                      disabled={busy()}
                      onPress={() => void toggle(path())}
                    />
                  </If>
                  <Tool
                    name="copy"
                    label={t("复制路径", "Copy path")}
                    onPress={() => void copy(path())}
                  />
                  <If when={!!link()}>
                    <Tool
                      name="external"
                      label={t("在浏览器中打开", "Open in browser")}
                      onPress={() => void open(link()!)}
                    />
                  </If>
                </View>
                <If when={!collapsed()}>
                  <Diff
                    store={props.actions.store}
                    file={entry().file}
                    t={t}
                    enabled={props.active}
                    split={split()}
                    query={null}
                    match={0}
                    loadContext={(first, end) => loadContext(path(), first, end)}
                    reveal={() => {}}
                    onQuote={props.quote}
                    comments={drafts().filter(
                      (item) =>
                        item.path === path() &&
                        item.rangeStart === commit()?.from &&
                        item.headSha === (commit()?.to || head()),
                    )}
                    onComment={(item) =>
                      void queue({
                        ...item,
                        headSha: commit()?.to || head(),
                        rangeStart: commit()?.from,
                      })
                    }
                    onRemove={remove}
                  />
                  <Each
                    of={data()?.threads.filter((thread) => thread.path === path()) ?? []}
                    key={(thread) => thread.id}
                  >
                    {(thread) => (
                      <Discussion
                        actions={props.actions}
                        headSha={head()}
                        thread={thread()}
                        refresh={reviews.retry}
                        quote={props.quote}
                        pending={!!data()?.pendingReview}
                      />
                    )}
                  </Each>
                </If>
              </View>
            );
          }}
        </Each>
        <Each
          of={
            data()?.threads.filter(
              (thread) => !files().some((entry) => entry.file.path === thread.path),
            ) ?? []
          }
          key={(thread) => thread.id}
        >
          {(thread) => (
            <Discussion
              actions={props.actions}
              headSha={head()}
              thread={thread()}
              refresh={reviews.retry}
              quote={props.quote}
              pending={!!data()?.pendingReview}
            />
          )}
        </Each>
      </Scroll>
    </View>
  );
}
