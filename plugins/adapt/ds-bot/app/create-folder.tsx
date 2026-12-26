// DS-Bot e818174f1: client/folder-menu.js. The Select owns search, navigation, dismissal and escape.
import { cleanup, signal, Scroll, Text, View, windowSize } from "nsh";
import { Button as BaseButton, Input, Dialog, Select, type SelectItem } from "nsh/base";
import {
  alpha,
  backdrop,
  dialogCard,
  Button,
  colors,
  inputLook,
  LabeledToggle,
} from "../../../../client/components/gallery-ui";
import {
  pickerLook,
  Chevron,
  listboxProps,
  listboxSearch,
  OptionRow,
  ListboxEmpty,
} from "../../../../client/components/gallery-ui/look/listbox";
import type { Workspace } from "../creation";
import {
  applyFolderOp,
  folderName,
  mergeFolderEntries,
  parsePathLines,
  sameSelection,
  MAX_EXTRA_DIRS,
  MAX_REMEMBERED,
  type FolderEntry,
} from "./create-folders";
import { CreateIcon, errorStyle, label, reason, row, type CreationContext } from "./create-ui";

type Api = CreationContext["api"];
type Listing = Awaited<ReturnType<Api["listFolders"]>>;
export function WorkingFolder(
  p: Pick<CreationContext, "api" | "t" | "disabled"> & {
    value: Workspace;
    testID?: string;
    kind?: "bot" | "team" | "room";
    multiple?: boolean;
    commit: (next: Workspace) => void | boolean | Promise<void | boolean>;
  },
) {
  const { api, t } = p;
  const info = signal<Awaited<ReturnType<Api["folders"]>>>({}),
    sessionFolders = signal<FolderEntry[]>([]);
  const open = signal(false),
    multi = signal(false),
    draft = signal(p.value),
    view = signal<"list" | "type" | "browse">("list");
  const typedDraft = signal(""),
    problem = signal(""),
    busy = signal(false),
    hidden = signal(false),
    listing = signal<Listing | null>(null),
    creating = signal(false),
    newName = signal("");
  let remembered: FolderEntry[] = [],
    generation = 0,
    path = "",
    saveFailed = false,
    settle: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    generation++;
    clearTimeout(settle);
  });
  const id = p.testID || "bot-folder";
  const team = p.kind === "team",
    room = p.kind === "room";
  const allowMultiple = () => !team && p.multiple !== false;
  const saving = signal(false),
    query = signal("");
  const blocked = () => p.disabled || saving();
  const teamPath = () => (!room && !team ? (info().team ?? "") : "");
  const teamLabel = () =>
    room ? t("各 Bot 自己的文件夹", "Each Bot's own folder") : t("团队工作区", "Team workspace");
  // Keep the last accepted edit visible until the host publishes its refreshed state.
  const optimistic = signal<{ previous: Workspace; next: Workspace } | null>(null);
  const shown = () => {
    const edit = optimistic();
    return edit && sameSelection(p.value, edit.previous) ? edit.next : p.value;
  };
  const current = () => shown().workDir || (team ? (info().team ?? "") : "");
  const summary = () =>
    (current() ? folderName(current()) : teamLabel()) +
    (shown().extraDirs.length ? " +" + shown().extraDirs.length : "");
  const subtitle = () =>
    shown().extraDirs.length
      ? shown().extraDirs.map(folderName).join(", ")
      : current() || teamPath();
  const checked = (dir: string) =>
    draft().workDir === dir ||
    (!draft().workDir && dir === teamPath()) ||
    (multi() && draft().extraDirs.includes(dir || teamPath()));
  const atLimit = () => multi() && draft().extraDirs.length >= MAX_EXTRA_DIRS;
  const folders = () => [
    ...(team ? [] : [{ path: "", title: teamLabel() }]),
    ...sessionFolders().filter((f) => f.path !== teamPath()),
  ];
  const rememberEntries = (entries: (string | FolderEntry)[]) => {
    const next = mergeFolderEntries(remembered, entries);
    remembered = next.length > MAX_REMEMBERED ? next.slice(next.length - MAX_REMEMBERED) : next;
  };
  // Upstream preloads the workspace path but still refreshes on every open.
  if (!p.disabled) {
    void api.folders().then(
      (next) => {
        if (generation !== 0) return;
        rememberEntries(next.folders ?? []);
        info.set(next);
      },
      () => {},
    );
  }
  function close() {
    generation++;
    saving.set(false);
    open.set(false);
    busy.set(false);
    query.set("");
  }
  async function submit() {
    if (!open() || blocked() || busy()) return;
    const next = multi() ? draft() : applyFolderOp(draft(), { type: "collapseSingle" });
    if (sameSelection(next, { workDir: current(), extraDirs: shown().extraDirs })) return close();
    if ((team && !next.workDir) || (next.extraDirs.length && !allowMultiple())) return;
    const ticket = ++generation;
    const previous = p.value;
    saving.set(true);
    problem.set("");
    try {
      const result = await p.commit(next);
      if (ticket !== generation) return;
      if (result === false) throw Error(t("保存失败", "Save failed"));
      clearTimeout(settle);
      optimistic.set(null);
      if (sameSelection(p.value, previous) && !sameSelection(p.value, next)) {
        optimistic.set({ previous, next });
        settle = setTimeout(() => optimistic.set(null), 1500);
      }
      close();
    } catch (e) {
      if (ticket !== generation) return;
      saveFailed = true;
      problem.set(reason(e));
      saving.set(false);
    }
  }
  function back() {
    if (saving()) return;
    generation++;
    saveFailed = false;
    busy.set(false);
    problem.set("");
    query.set("");
    view.set("list");
    creating.set(false);
  }
  async function run(task: () => Promise<() => void>) {
    const ticket = ++generation;
    busy.set(true);
    problem.set("");
    try {
      const update = await task();
      if (ticket === generation) update();
    } catch (e) {
      if (ticket === generation) problem.set(reason(e));
    } finally {
      if (ticket === generation) busy.set(false);
    }
  }
  function openMenu() {
    if (blocked() || open()) return;
    open.set(true);
    back();
    draft.set({ workDir: current(), extraDirs: shown().extraDirs });
    multi.set(allowMultiple() && shown().extraDirs.length > 0);
    const pickedNow = [...(current() ? [current()] : []), ...shown().extraDirs];
    rememberEntries(pickedNow);
    sessionFolders.set(
      mergeFolderEntries([], [...pickedNow, ...(info().folders ?? []), ...remembered], teamPath()),
    );
    loadFolders();
  }
  function loadFolders() {
    if (busy() || blocked()) return;
    saveFailed = false;
    void run(async () => {
      const next = await api.folders();
      return () => {
        info.set(next);
        if (team && !shown().workDir && next.team) draft.set({ workDir: next.team, extraDirs: [] });
        rememberEntries(next.folders ?? []);
        sessionFolders.set(
          mergeFolderEntries(sessionFolders(), [...(next.folders ?? []), current()], teamPath()),
        );
      };
    });
  }
  function stage(next: Workspace, paths: string[]) {
    if (next.extraDirs.length > MAX_EXTRA_DIRS) {
      problem.set(
        t(`最多添加 ${MAX_EXTRA_DIRS} 个额外文件夹。`, `Up to ${MAX_EXTRA_DIRS} extra folders.`),
      );
      return;
    }
    draft.set(next);
    problem.set("");
    rememberEntries(paths);
    sessionFolders.set(mergeFolderEntries(sessionFolders(), paths, teamPath()));
    if (!multi()) void submit();
  }
  function pick(path: string) {
    if (blocked() || busy() || (atLimit() && !checked(path))) return;
    stage(
      applyFolderOp(draft(), {
        type: !multi() ? "pickSingle" : path ? "toggle" : "toggleDefault",
        path,
        teamPath: teamPath(),
      }),
      [path],
    );
  }
  function typed() {
    if (blocked() || busy()) return;
    if (!multi()) {
      if (typedDraft().trim()) pick(typedDraft().trim());
      return;
    }
    const paths = parsePathLines(typedDraft());
    if (!paths.length) return;
    stage(applyFolderOp(draft(), { type: "addMany", paths, teamPath: teamPath() }), paths);
    if (!problem()) back();
  }
  function browse(next: string) {
    if (!open() || blocked()) return;
    path = next;
    view.set("browse");
    listing.set(null);
    creating.set(false);
    void run(async () => {
      const result = await api.call<Listing>("folder-list", {
        path: next,
        ...(hidden() ? { includeHidden: true } : {}),
      });
      return () => listing.set(result);
    });
  }
  function createFolder() {
    const name = newName().trim(),
      current = listing()?.path;
    if (!name || !current || busy() || blocked()) return;
    void run(async () => {
      const res = await api.call<{ path: string }>("folder-mkdir", { path: current, name });
      return () => browse(res?.path || current);
    });
  }
  const parent = () => listing()?.crumbs?.at(-2);
  const done = () =>
    draft().extraDirs.length
      ? t(`完成 (${draft().extraDirs.length + 1})`, `Done (${draft().extraDirs.length + 1})`)
      : t("完成", "Done");
  const text = () => ({ ...label(), fontSize: 13, numberOfLines: 1, flex: 1 });
  const hover = () => ({ backgroundColor: alpha(colors.text, 0.06) });
  const search = t("搜索文件夹或路径", "Search folders or paths");
  const items = (): SelectItem[] => {
    const rows: SelectItem[] = folders().map((f) => ({
      value: "path:" + f.path,
      title: f.title,
      keywords: [f.path || teamPath()],
      disabled: busy() || blocked() || (atLimit() && !checked(f.path)),
    }));
    rows.push(
      {
        value: "browse",
        title: t("浏览文件夹…", "Browse folders…"),
        disabled: busy() || blocked(),
      },
      {
        value: "type",
        title: multi() ? t("输入多个路径…", "Enter paths…") : t("输入路径…", "Enter a path…"),
        disabled: atLimit() || busy() || blocked(),
      },
    );
    return rows.map((item) => ({ ...item, group: "folders" }));
  };
  function select(value: string | null) {
    if (!open() || !value || blocked() || busy()) return;
    query.set("");
    if (value === "browse") return browse(draft().workDir || teamPath());
    if (value === "type") {
      problem.set("");
      typedDraft.set(multi() ? "" : draft().workDir);
      view.set("type");
    } else if (value.startsWith("path:")) pick(value.slice(5));
  }
  function status() {
    return (
      <>
        <If when={busy() || saving()}>
          <Text style={label()}>
            {saving() ? t("正在保存…", "Saving…") : t("正在读取…", "Loading…")}
          </Text>
        </If>
        <If when={!!problem()}>
          <Text role="alert" style={errorStyle()}>
            {problem()}
          </Text>
        </If>
        <If when={atLimit()}>
          <Text style={label()}>{t("最多添加 8 个额外文件夹。", "Up to 8 extra folders.")}</Text>
        </If>
      </>
    );
  }
  function header() {
    return (
      <View style={{ gap: 4, padding: 6 }}>
        <If when={allowMultiple()}>
          <View style={{ ...row, gap: 6, justifyContent: "space-between", flexWrap: "wrap" }}>
            <LabeledToggle
              label={t("多选", "Multiple")}
              value={multi()}
              onChange={(v) => {
                if (!blocked() && !busy()) {
                  multi.set(v);
                  problem.set("");
                }
              }}
            />
            <If when={multi() || !!draft().extraDirs.length}>
              <Button
                testID={id + "-done"}
                size="small"
                variant="ghost"
                label={multi() ? done() : t("完成", "Done")}
                disabled={blocked() || busy()}
                onPress={submit}
              />
            </If>
          </View>
        </If>
        {status()}
        <If when={!!problem()}>
          <Button
            size="small"
            variant="ghost"
            label={t("重试", "Retry")}
            disabled={blocked() || busy()}
            onPress={() => (saveFailed ? submit() : loadFolders())}
          />
        </If>
      </View>
    );
  }
  return (
    <>
      <Select
        {...listboxProps({ minWidth: Math.min(328, windowSize().width - 20) })}
        {...listboxSearch()}
        testID={id}
        searchable
        searchPlaceholder={search}
        searchAccessibilityLabel={search}
        searchTestID={id + "-search"}
        accessibilityLabel={summary() + (subtitle() ? " · " + subtitle() : "")}
        open={open() && view() === "list"}
        disabled={p.disabled && !saving()}
        items={items()}
        value={null}
        query={query()}
        onQueryChange={(e) => query.set(e.query)}
        onOpenChange={(e) => {
          if (e.open) return openMenu();
          if (view() !== "list" || e.reason === "select" || saving()) return;
          if (
            (e.reason === "pressOutside" || e.reason === "triggerPress") &&
            !blocked() &&
            !busy() &&
            allowMultiple() &&
            !problem()
          )
            void submit();
          else close();
        }}
        onChange={(e) => select(e.value)}
        renderGroup={header}
        empty={<ListboxEmpty label={t("无匹配项", "No matches")} />}
        trigger={
          <View {...pickerLook({ open, disabled: blocked, style: { height: 48, minWidth: 0 } })}>
            <CreateIcon icon="Folder" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 14, color: colors.text, numberOfLines: 1 }}>
                {summary()}
              </Text>
              <If when={!!subtitle()}>
                <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                  {subtitle()}
                </Text>
              </If>
            </View>
            <Chevron open={open()} />
          </View>
        }
        renderItem={(item) => (
          <View style={row}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <OptionRow
                item={item}
                check={false}
                lead={<CreateIcon icon={item.value === "type" ? "Text" : "Folder"} />}
                detail={
                  item.value.startsWith("path:") ? item.value.slice(5) || teamPath() : undefined
                }
                note={
                  multi() && item.value === "path:" + draft().workDir
                    ? t("主目录", "Primary")
                    : undefined
                }
              />
            </View>
            <If when={item.value.startsWith("path:") && checked(item.value.slice(5))}>
              <CreateIcon icon="Check" color={colors.accent} />
            </If>
          </View>
        )}
      />
      <If when={open() && view() !== "list"}>
        <Dialog
          open
          animation="fade"
          backdropStyle={backdrop()}
          style={{ width: 440, maxWidth: "94%", maxHeight: "80%", margin: "auto" }}
          onOpenChange={(e) => {
            if (!e.open && !saving()) back();
          }}
        >
          <View style={{ ...dialogCard(), gap: 8, maxHeight: "100%" }}>
            <View style={{ ...row, gap: 6, justifyContent: "space-between", flexWrap: "wrap" }}>
              <Button
                testID={id + "-back"}
                size="small"
                variant="ghost"
                icon="back"
                label={t("返回", "Back")}
                disabled={saving()}
                onPress={back}
              />
              <If when={multi()}>
                <Button
                  size="small"
                  variant="ghost"
                  label={done()}
                  disabled={blocked() || busy()}
                  onPress={submit}
                />
              </If>
              <Button
                size="small"
                variant="ghost"
                label={t("取消", "Cancel")}
                disabled={saving()}
                onPress={close}
              />
            </View>
            {status()}
            <If when={!!problem() && view() === "browse" && !listing()}>
              <Button
                size="small"
                variant="ghost"
                label={t("重试", "Retry")}
                disabled={blocked() || busy()}
                onPress={() => browse(path)}
              />
            </If>
            <If when={view() === "type"}>
              <Input
                testID="bot-folder-path"
                autoFocus
                multiline={multi()}
                value={typedDraft()}
                placeholder={
                  multi()
                    ? t("每行一个路径", "One folder path per line")
                    : t("文件夹完整路径", "Full path of a folder")
                }
                onChange={(e) => {
                  typedDraft.set(e.value);
                  problem.set("");
                }}
                onSubmit={typed}
                {...inputLook({
                  multiline: multi(),
                  style: multi() ? { minHeight: 90 } : undefined,
                })}
              />
              <Button
                testID="bot-folder-choose"
                label={multi() ? t("添加", "Add") : t("使用此文件夹", "Use this folder")}
                disabled={blocked() || !typedDraft().trim()}
                onPress={typed}
              />
            </If>
            <If when={view() === "browse" && !!listing()}>
              <View style={{ ...row, gap: 4, flexWrap: "wrap" }}>
                <Button
                  variant="ghost"
                  size="small"
                  label={
                    hidden() ? t("不显示隐藏项", "Hide hidden") : t("显示隐藏项", "Show hidden")
                  }
                  disabled={blocked() || busy()}
                  onPress={() => {
                    hidden.set(!hidden());
                    browse(listing()!.path);
                  }}
                />
                <Button
                  variant="ghost"
                  size="small"
                  label={t("新建文件夹", "New folder")}
                  disabled={blocked() || busy()}
                  onPress={() => {
                    newName.set("");
                    creating.set(!creating());
                  }}
                />
              </View>
              <Text style={{ ...label(), numberOfLines: 1 }}>{listing()?.path}</Text>
              <If when={creating()}>
                <View style={{ ...row, gap: 4 }}>
                  <Input
                    autoFocus
                    value={newName()}
                    {...inputLook({ style: { flex: 1 } })}
                    placeholder={t("新文件夹名称", "New folder name")}
                    onChange={(e) => newName.set(e.value)}
                    onSubmit={createFolder}
                  />
                  <Button
                    size="small"
                    label={t("创建", "Create")}
                    disabled={blocked() || !newName().trim() || busy()}
                    onPress={createFolder}
                  />
                </View>
              </If>
              <Scroll style={{ flexShrink: 1, minHeight: 0 }}>
                <View style={{ gap: 2 }}>
                  <If when={!!parent()}>
                    <Button
                      variant="ghost"
                      size="small"
                      label={t("上一级", "Up one level")}
                      disabled={blocked() || busy()}
                      onPress={() => browse(parent()!.path)}
                    />
                  </If>
                  <Each of={listing()?.entries ?? []} key={(f) => f.path}>
                    {(f) => (
                      <View style={{ ...row, gap: 4 }}>
                        <BaseButton
                          style={{ ...row, padding: 8, gap: 6, borderRadius: 6, flex: 1 }}
                          hoverStyle={hover()}
                          disabled={blocked() || busy()}
                          onPress={() => browse(f().path)}
                        >
                          <CreateIcon icon="Folder" />
                          <Text style={text()}>{f().name}</Text>
                        </BaseButton>
                        <If when={multi()}>
                          <Button
                            size="small"
                            variant="ghost"
                            label={checked(f().path) ? t("移除", "Remove") : t("添加", "Add")}
                            disabled={blocked() || busy() || (!checked(f().path) && atLimit())}
                            onPress={() => pick(f().path)}
                          />
                        </If>
                      </View>
                    )}
                  </Each>
                  <If when={listing()?.entries.length === 0}>
                    <Text style={label()}>{t("没有子文件夹", "No folders inside.")}</Text>
                  </If>
                  <If when={!!listing()?.truncated}>
                    <Text style={label()}>
                      {t("部分文件夹未显示", "Some folders are not shown.")}
                    </Text>
                  </If>
                </View>
              </Scroll>
              <Button
                testID="bot-folder-choose"
                disabled={
                  blocked() ||
                  busy() ||
                  !listing()?.path ||
                  (atLimit() && !checked(listing()?.path ?? ""))
                }
                label={
                  multi() && checked(listing()?.path ?? "")
                    ? t("移除此文件夹", "Remove this folder")
                    : multi()
                      ? t("添加此文件夹", "Add this folder")
                      : t("使用此文件夹", "Use this folder")
                }
                onPress={() => pick(listing()!.path)}
              />
            </If>
          </View>
        </Dialog>
      </If>
    </>
  );
}
