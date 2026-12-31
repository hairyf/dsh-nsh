// DS-Bot e818174f1: client/folder-menu.js. All workspace fields share the draft and commit path.
import { cleanup, computed, signal, Text, View } from "nsh";
import {
  createFilePicker,
  FilePickerDialog,
  isLocalPickerDevice,
} from "../../../../../client/app/ui/file-picker";
import { Button, LabeledToggle } from "../../../../../client/components/gallery-ui";
import { pathKey } from "../../../../../client/app/features/sessions/workspace-tree";
import { workspaceName, type DialogChoice } from "../../../../../client/app/ui/workspace-picker";
import { dsBotMeta } from "../../meta";
import { DialogSelect } from "../selectors/dialog-select";
import type { Workspace } from "../../shared/creation";
import {
  applyFolderOp,
  folderName,
  mergeFolderEntries,
  pickedFolders,
  sameSelection,
  MAX_EXTRA_DIRS,
  MAX_REMEMBERED,
  type FolderEntry,
} from "./create-folders";
import { errorStyle, label, reason, row, type CreationContext } from "./create-ui";

type Api = CreationContext["api"];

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
    browsing = signal(false),
    problem = signal(""),
    busy = signal(false);
  const picker = createFilePicker(t);
  let remembered: FolderEntry[] = [],
    generation = 0,
    retry: () => void = loadFolders,
    settle: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    generation++;
    clearTimeout(settle);
  });
  const id = p.testID || "bot-folder";
  const team = p.kind === "team",
    room = p.kind === "room";
  const allowMultiple = () => !team && p.multiple !== false;
  const saving = signal(false);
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
  const names = computed(() => new Map(api.workspaces().filter((ws) => !ws.execHostId).map((ws) => [pathKey(ws.path), ws.name])));
  const displayName = (path: string, fallback = folderName(path)) => {
    const key = pathKey(path);
    const name = names().get(key) || (key.endsWith(dsBotMeta.modeWorkspaceSuffix!) ? dsBotMeta.title.en : fallback);
    return workspaceName(name, t("默认工作区", "Default workspace"));
  };
  const summary = () =>
    (current() ? displayName(current()) : teamLabel()) +
    (shown().extraDirs.length ? " +" + shown().extraDirs.length : "");
  const subtitle = () => [current() || teamPath(), ...shown().extraDirs].filter(Boolean).join(", ");
  const primary = (dir: string) => (draft().workDir || teamPath()) === (dir || teamPath());
  const checked = (dir: string) =>
    primary(dir) || (multi() && draft().extraDirs.includes(dir || teamPath()));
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
      retry = submit;
      problem.set(reason(e));
      saving.set(false);
    }
  }

  function openMenu() {
    if (blocked() || open()) return;
    open.set(true);
    browsing.set(false);
    draft.set({ workDir: current(), extraDirs: shown().extraDirs });
    multi.set(allowMultiple() && shown().extraDirs.length > 0);
    const pickedNow = [...(current() ? [current()] : []), ...shown().extraDirs];
    rememberEntries(pickedNow);
    sessionFolders.set(
      mergeFolderEntries([], [...pickedNow, ...(info().folders ?? []), ...remembered], teamPath()),
    );
    loadFolders();
  }
  async function loadFolders() {
    if (busy() || blocked()) return;
    const ticket = ++generation;
    busy.set(true);
    problem.set("");
    try {
      const next = await api.folders();
      if (ticket !== generation) return;
      info.set(next);
      if (team && !shown().workDir && next.team) draft.set({ workDir: next.team, extraDirs: [] });
      rememberEntries(next.folders ?? []);
      sessionFolders.set(
        mergeFolderEntries(sessionFolders(), [...(next.folders ?? []), current()], teamPath()),
      );
    } catch (e) {
      if (ticket !== generation) return;
      retry = loadFolders;
      problem.set(reason(e));
    } finally {
      if (ticket === generation) busy.set(false);
    }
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
  // Some existing Bots store the team's path explicitly. The list represents it
  // by the default row, so toggling it must never add the primary as an extra.
  const selectionForEdit = () =>
    teamPath() && draft().workDir === teamPath() ? { ...draft(), workDir: "" } : draft();
  function pick(path: string) {
    if (blocked() || busy() || (atLimit() && !checked(path))) return;
    stage(
      applyFolderOp(selectionForEdit(), {
        type: !multi() ? "pickSingle" : path ? "toggle" : "toggleDefault",
        path,
        teamPath: teamPath(),
      }),
      [path],
    );
  }
  async function browse() {
    if (!open() || blocked() || busy() || browsing()) return;
    const ticket = ++generation;
    const device = api.pickerDevice;
    const scope = device.deviceScope?.();
    const local = isLocalPickerDevice(device);
    const valid = () =>
      ticket === generation &&
      !blocked() &&
      scope === device.deviceScope?.() &&
      local === isLocalPickerDevice(device);
    const directory = draft().workDir || teamPath();
    const multiple = multi();
    browsing.set(true);
    try {
      const paths = await picker.pick({
        mode: "directory",
        title: t("选择文件夹", "Choose a folder"),
        testID: id + "-picker",
        scope,
        valid,
        local,
        directory,
        multiple,
        limit: multiple ? MAX_EXTRA_DIRS + (directory ? 1 : 0) : 1,
        selected: multiple ? [directory, ...draft().extraDirs].filter(Boolean) : undefined,
        list: api.listFolders,
        createFolder: api.createFolder,
      });
      if (!valid() || !paths.length) return;
      if (multiple) stage(pickedFolders(draft(), paths, teamPath()), paths);
      else pick(paths[0]);
    } catch (e) {
      if (!valid()) return;
      retry = browse;
      problem.set(reason(e));
    } finally {
      browsing.set(false);
    }
  }
  const done = () =>
    draft().extraDirs.length
      ? t(`完成 (${draft().extraDirs.length + 1})`, `Done (${draft().extraDirs.length + 1})`)
      : t("完成", "Done");
  const items = (): DialogChoice[] =>
    folders().map(({ path, title }) => ({
      id: path || "default",
      label: path ? displayName(path, title) : title,
      keywords: [path || teamPath(), title],
      detail: path || teamPath(),
      icon: "folder",
      checked: checked(path),
      note: multi() && primary(path) ? t("主目录", "Primary") : undefined,
      disabled: busy() || (atLimit() && !checked(path)),
    }));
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
  function footer() {
    return (
      <View style={{ gap: 4, padding: 6 }}>
        {status()}
        <View
          testID={id + "-actions"}
          style={{ ...row, gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}
        >
          <If when={!!problem()}>
            <Button
              size="small"
              variant="ghost"
              label={t("重试", "Retry")}
              disabled={blocked() || busy()}
              onPress={() => retry()}
            />
          </If>
          <If when={allowMultiple()}>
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
          </If>
          <Button
            testID={id + "-browse"}
            size="small"
            variant="secondary"
            label={t("浏览文件夹…", "Browse folders…")}
            disabled={blocked() || busy()}
            onPress={browse}
          />
          <Button
            testID={id + "-cancel"}
            size="small"
            variant="ghost"
            label={t("取消", "Cancel")}
            disabled={saving()}
            onPress={close}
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
      </View>
    );
  }
  // Dialog has already dismissed natively on a backdrop press. Unmount it
  // while saving so a failed commit can reopen the same staged selection.
  const dismissed = signal(false);
  async function dismissOutside() {
    if (saving()) return;
    if (blocked() || busy() || !allowMultiple() || problem()) return close();
    dismissed.set(true);
    await submit();
    dismissed.set(false);
  }
  return (
    <>
      <DialogSelect
        folder
        id={id}
        settings={team}
        t={t}
        label={summary()}
        accessibilityLabel={summary() + (subtitle() ? " · " + subtitle() : "")}
        disabled={p.disabled}
        busy={saving()}
        open={open() && !browsing() && !dismissed()}
        show={openMenu}
        close={close}
        outside={dismissOutside}
        search={t("搜索文件夹或路径", "Search folders or paths")}
        items={items()}
        select={(key) => pick(key === "default" ? "" : key)}
        footer={footer}
      />
      <FilePickerDialog picker={picker} />
    </>
  );
}
