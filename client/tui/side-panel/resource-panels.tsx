import { catalog } from "../../registry/catalog";
import { computed, effect, Image, linkedSignal, signal, untracked, View } from "nsh";
import { tuiManagers } from "../../inject/tui";
import type { TuiPluginAdapter } from "../../inject/tui-types";
import { Button, Collapsible, DiffView, Tab, Tabs } from "nsh/base";
import { disclosureTriggerLook } from "../../components/gallery-ui/look/disclosure";
import { patchFor } from "../../components/native/diff-view-card";
import { diffCounts } from "../../shared/diff-counts";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import type { FileEntry } from "../../shared/domain-types";
import type { FilePreview } from "../../shared/contracts/rpc";
import { previewError } from "../../shared/file-preview";
import { localWorkspace } from "../../shared/workspace-access";
import { cleanText } from "../messages/transcript-model";
import { workspaceTitle } from "../utils/labels";
import { bundleSummary, bundleTitle, tuiBundles, tuiGroup } from "../../shared/management";
import { bindSurface, cursorFor, Line, Press, Row, Section, type Surface } from "./surface";

function pathKey(path: string | null) {
  const normalized = (path ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(normalized) ? normalized.toLowerCase() : normalized;
}

function FileContents(props: { ctx: Surface }) {
  const { panel, t, store } = props.ctx;
  const result = signal<FilePreview | null>(null);
  const error = signal("");
  effect(() => {
    const file = panel.file();
    result.set(null);
    error.set("");
    if (!file?.request) {
      error.set(t("Attachment unavailable.", "附件不可用。"));
      return;
    }
    let disposed = false;
    store.requestAsync<FilePreview>("files/preview", file.request).then(
      value => { if (!disposed) result.set(value); },
      reason => { if (!disposed) error.set(cleanText(previewError(reason, (cn, en) => t(en, cn)))); },
    );
    return () => { disposed = true; };
  });
  const content = computed(() => {
    const file = result();
    if (!file || file.kind === "image") return "";
    switch (file.kind) {
      case "archive": return cleanText(file.archiveEntries?.join("\n") ?? "");
      case "table": return cleanText(file.rows?.map(row => row.join(" │ ")).join("\n") ?? "");
      case "text": case "markdown": case "document": return cleanText(file.content);
      default: return t("No terminal preview", "终端暂不支持预览") + " · " + cleanText(file.mediaType) + " · " + file.size + " B";
    }
  });
  return (
    <View testID="tui-file-preview">
      <Press ctx={props.ctx} text={t("Back", "返回")} run={panel.closeFile} testID="tui-file-back" />
      <Line wrap bold text={cleanText(panel.file()?.name ?? "")} />
      <If when={!result() && !error()}><Line dim text={t("Loading file…", "正在加载文件…")} /></If>
      <If when={!!error()}>
        <Line wrap text={error()} />
        <If when={!!panel.file()?.request}>
          <Press ctx={props.ctx} text={t("Retry", "重试")} run={panel.reloadFile} testID="tui-file-retry" />
        </If>
      </If>
      <If when={result()?.kind === "image"}>
        <Image src={result()?.content ?? ""} style={{ width: props.ctx.width() * CELL_WIDTH, height: Math.max(1, props.ctx.rows() - 2) * CELL_HEIGHT, objectFit: "contain" }} />
      </If>
      <If when={!!result() && result()?.kind !== "image"}>
        <Line wrap text={content() || t("Empty file", "空文件")} />
      </If>
      <If when={result()?.truncated}><Line dim text={t("Preview truncated", "仅显示部分内容")} /></If>
    </View>
  );
}

export function WorkspacePanel(props: { ctx: Surface }) {
  const { panel, t, store } = props.ctx;
  const cwd = () => props.ctx.store.transcript().cwd;
  const local = () => localWorkspace(store, cwd() ?? "");
  const entries = signal<FileEntry[]>([]);
  const files = signal(false);
  const path = signal("");
  const history: string[] = [];
  const registry = computed(() => {
    const sessions = props.ctx.store.sessions().filter(s => !s.archived && !s.parentSessionId);
    return props.ctx.store.workspaces().map(ws => ({
      ...ws,
      sessions: sessions.filter(s => s.workspaceId === ws.id || (!s.workspaceId && pathKey(s.cwd) === pathKey(ws.path))),
    }));
  });
  const cursor = cursorFor(() => files() ? entries().length : registry().length);
  const changes = () => props.ctx.store.transcript().changes.length ? props.ctx.store.transcript().changes : props.ctx.store.gitStatus().changedFiles;
  const diff = signal("");
  const load = (dir: string) => {
    path.set(dir);
    entries.set(local() ? store.call<FileEntry[]>("files/list", { path: dir, cwd: cwd() }) ?? [] : []);
    cursor.select(0);
  };
  const refresh = () => {
    props.ctx.store.refreshBootstrap();
    props.ctx.store.refreshGit();
    if (files()) load(path());
  };
  // Never request files for an invisible panel or a stale session.
  untracked(() => { if (!panel.file()) store.refreshGit(); });
  const switchMode = () => {
    files.update(v => !v);
    history.length = 0;
    if (files()) load("");
    else cursor.select(0);
  };
  // The service can return canonical absolute paths, including UNC paths.
  // Navigate only the directories we actually entered, never above the root.
  const up = () => load(history.pop() ?? "");
  const open = () => {
    if (!files()) { props.ctx.onScene?.("supervisor"); return; }
    const item = entries()[cursor.current()];
    if (!item) return;
    if (item.isDir) { history.push(path()); load(item.path); }
    else if (local()) panel.openFile(item.name, { path: item.path, cwd: cwd() ?? undefined, sessionId: store.activeSessionId() ?? undefined });
  };
  bindSurface(
    props.ctx,
    () => panel.file() ? t("Esc back · ↑↓ scroll · r reload", "Esc 返回 · ↑↓ 滚动 · r 刷新") : t("↵ open · r refresh · Tab files", "↵ 打开 · r 刷新 · Tab 文件"),
    (key) => {
      if (panel.file()) {
        if (key === "escape") panel.closeFile();
        else if (key === "r") panel.reloadFile();
        else return false;
        return true;
      }
      if (cursor.move(key)) return true;
      if (key === "r") refresh();
      else if (key === "tab") switchMode();
      else if (key === "enter") open();
      else if (key === "escape" && files() && path()) up();
      else return false;
      return true;
    },
  );
  return (
    <If when={!panel.file()} else={<FileContents ctx={props.ctx} />}>
      <Section ctx={props.ctx} title={props.ctx.t("Current workspace", "当前工作区")} />
      <Line wrap text={cwd() || "—"} />
      <If when={props.ctx.store.gitStatus().isRepo}>
        <Line
          dim
          text={`⎇ ${props.ctx.store.gitStatus().branch} · ${props.ctx.store.gitStatus().headShort} · Δ${props.ctx.store.gitStatus().dirtyCount}`}
        />
      </If>
      <View class="flex-row">
        <Press
          ctx={props.ctx}
          text={files() ? props.ctx.t("Workspaces", "工作区") : props.ctx.t("Files", "文件")}
          run={switchMode}
        />
        <Press ctx={props.ctx} text={props.ctx.t("Refresh", "刷新")} run={refresh} />
      </View>
      <If when={!files()}>
        <Section
          ctx={props.ctx}
          title={`${props.ctx.t("Workspaces", "工作区")} · ${registry().length}`}
        />
        <If when={!registry().length}>
          <Line dim text={props.ctx.t("No registered workspaces.", "尚未登记工作区。")} />
        </If>
        <Each of={registry()} key={(w) => w.id}>
          {(ws, i) => (
            <View>
              <Row
                ctx={props.ctx}
                selected={cursor.current() === i()}
                label={`${pathKey(cwd()) === pathKey(ws().path) ? "● " : ""}${workspaceTitle(ws().name, props.ctx.store.settings().lang)} · ${ws().sessions.length}`}
                detail={ws().path}
                run={() => cursor.select(i())}
              />
              <If when={cursor.current() === i()}>
                <Each of={ws().sessions} key={(s) => s.id}>
                  {(s) => (
                    <Button
                      focusable={false}
                      onPress={() => {
                        props.ctx.store.selectSession(s().id);
                        props.ctx.panel.focusChat();
                      }}
                    >
                      <Line dim text={`  └ ${s().title}`} />
                    </Button>
                  )}
                </Each>
              </If>
            </View>
          )}
        </Each>
      </If>
      <If when={files()}>
        <Section ctx={props.ctx} title={path() || "."} />
        <If when={!!path()}>
          <Press ctx={props.ctx} text=".." run={up} />
        </If>
        <If when={!local()}><Line wrap dim text={t("File browsing requires a local workspace.", "仅本地工作区支持浏览文件。")} /></If>
        <Each of={local() ? entries() : []} key={(entry) => entry.path}>
          {(entry, i) => (
            <View>
              <Row
                ctx={props.ctx}
                selected={cursor.current() === i()}
                label={`${entry().isDir ? "▸ " : "  "}${entry().name}`}
                run={() => {
                  cursor.select(i());
                  open();
                }}
              />
            </View>
          )}
        </Each>
        <If when={!!changes().length}>
          <Section ctx={props.ctx} title={props.ctx.t("Changes", "文件变更")} />
        </If>
        <Each of={changes()} key={(c) => c.path}>
          {(file) => {
            const shown = () => diff() === file().path;
            const patch = computed(() => patchFor(file().lines));
            return (
              <Collapsible
                open={shown()}
                content={
                  <If when={patch().rows > 0}>
                    <DiffView
                      patch={patch().text}
                      language={file().path}
                      layout="unified"
                      indicators="classic"
                      lineNumbers={false}
                      highlighting={false}
                      softWrap
                      lineHeight={CELL_HEIGHT}
                      style={{ height: Math.min(patch().rows, 15) * CELL_HEIGHT }}
                    />
                  </If>
                }
              >
                <Button
                  focusable={false}
                  expanded={shown()}
                  {...disclosureTriggerLook()}
                  onPress={() => diff.set(shown() ? "" : file().path)}
                >
                  <Line text={[diffCounts(file().additions, file().deletions, " "), file().path].filter(Boolean).join(" ")} />
                </Button>
              </Collapsible>
            );
          }}
        </Each>
      </If>
    </If>
  );
}

export function PluginsPanel(props: { ctx: Surface }) {
  const { store, t } = props.ctx;
  const slots = computed(() => tuiManagers(store));
  const groups = computed(() => ["plugins", "skills", ...slots().map((slot) => slot.id)], {
    equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  });
  const group = linkedSignal((): string => {
    store.deviceScope();
    groups();
    return "plugins";
  });
  const title = (id: string) =>
    id === "plugins"
      ? t("Plugins", "插件")
      : id === "skills"
        ? t("Skills", "技能")
        : (slots().find((slot) => slot.id === id)?.title ?? "");
  const cycle = (step: number) => {
    const ids = groups();
    group.set(ids[(ids.indexOf(group()) + step + ids.length) % ids.length]);
  };
  return (
    <View>
      <Tabs orientation="horizontal" class="flex-row" style={{ height: CELL_HEIGHT }}>
        <Each of={groups()} key={(id) => id}>
          {(g) => (
            <Tab
              testID={"tui-plugin-group-" + g()}
              focusable={false}
              selected={group() === g()}
              onPress={() => {
                props.ctx.panel.focusPanel();
                group.set(g());
              }}
            >
              <Line text={title(g())} />
            </Tab>
          )}
        </Each>
      </Tabs>
      <Each of={[group()]} key={(id) => id}>
        {(id) => (
          <PluginGroup
            ctx={props.ctx}
            group={id}
            title={title(id())}
            cycle={cycle}
            slot={slots().find((slot) => slot.id === id())}
          />
        )}
      </Each>
    </View>
  );
}

function PluginGroup(props: {
  ctx: Surface;
  group: () => string;
  title: string;
  cycle: (step: number) => void;
  slot?: TuiPluginAdapter["management"];
}) {
  const { group } = props;
  const custom = props.slot?.create(props.ctx.store);
  const m = () => props.ctx.store.management;
  m().observe(props.ctx.store, () => (group() === "plugins" ? "plugins" : null));
  const error = () =>
    custom ? custom.error() : group() === "plugins" ? m().errors().plugins : undefined;
  const busy = () => (custom ? custom.loading() : group() === "plugins" && !!m().loading().plugins);
  const listed = computed(() => tuiBundles(m().bundles(), m().plugins()));
  const manageable = (name: string) =>
    listed().find((b) => b.name === name && !b.readOnlyReason && tuiGroup(b) !== "base");
  const entries = computed(() => {
    if (group() === "skills")
      return props.ctx.store
        .skills()
        .map((s) => ({ id: s.name, label: `/${s.name}`, detail: s.description }));
    if (custom) return custom.panelEntries();
    const lang = props.ctx.store.settings().lang;
    return listed()
      .map(catalog.display)
      .map((b) => ({
        id: b.name,
        label: `${b.error ? "✗" : b.readOnlyReason ? "⚠" : b.enabled ? "✓" : "·"} ${bundleTitle(b, lang)} ${b.version ?? ""}`,
        detail: [
          b.name,
          bundleSummary(b, lang),
          b.readOnlyReason,
          b.error?.code,
          `${props.ctx.t("Rows", "条目")} ${b.rows?.length ?? 0} · ${props.ctx.t("Overrides", "覆盖")} ${b.overrides?.length ?? 0}`,
        ]
          .filter(Boolean)
          .join("\n"),
      }));
  });
  const section = (i: number) => {
    if (group() !== "plugins") return "";
    const kind = (index: number) => {
      const row = m().bundles().find(b => b.name === entries()[index]?.id);
      return row && tuiGroup(row);
    };
    const name = kind(i);
    if (!name || kind(i - 1) === name) return "";
    return {
      extra: props.ctx.t("Installed", "已安装"),
      experimental: props.ctx.t("Experimental", "实验功能"),
      base: props.ctx.t("Official extensions", "官方扩展"),
    }[name];
  };
  const cursor = cursorFor(() => entries().length);
  const open = signal("");
  const manage = signal("");
  const pending = signal<"remove" | "toggle" | null>(null);
  const toggle = () => {
    const item = entries()[cursor.current()];
    if (!item) return;
    if (group() === "skills") { props.ctx.store.draft.set(`${item.label} `); props.ctx.panel.focusChat(); return; }
    open.set(open() === item.id ? "" : item.id);
  };
  const startManage = () => {
    const item = entries()[cursor.current()];
    if (group() !== "plugins" || !item || !manageable(item.id)) return;
    open.set(item.id); manage.set(item.id); pending.set(null);
  };
  const plugin = () => manageable(manage());
  const write = async (remove: boolean) => {
    const p = plugin();
    if (!p || (remove && !p.removable)) return;
    const action = remove ? "remove" : "toggle";
    if (pending() !== action) { pending.set(action); return; }
    pending.set(null);
    const ok = remove ? await m().pluginChange("plugins/remove", { name: p.name }) : await m().pluginChange("plugins/toggleBundle", { name: p.name, enabled: !p.enabled });
    if (ok) manage.set("");
  };
  bindSurface(
    props.ctx,
    () =>
      manage()
        ? props.ctx.t("↵ toggle · d remove", "↵ 启停 · d 移除")
        : props.ctx.t("Tab group · m manage · i install", "Tab 分组 · m 管理 · i 安装"),
    (key) => {
      if (manage()) {
        if (key === "escape") {
          pending.set(null);
          manage.set("");
        } else if (key === "d") write(true);
        else if (key === "enter" || key === "space") write(pending() === "remove");
        return true;
      }
      if (cursor.move(key)) return true;
      if (key === "tab" || key === "shift+tab") props.cycle(key === "tab" ? 1 : -1);
      else if (key === "enter" || key === "space") toggle();
      else if (key === "m") startManage();
      else if (key === "i") props.ctx.onScene?.("plugins");
      else if (key === "d") {
        props.ctx.store.runDoctor();
        props.ctx.store.overlay.set("doctor");
      } else if (key === "escape" && open()) open.set("");
      else return false;
      return true;
    },
  );
  return (
    <View>
      <Section ctx={props.ctx} title={props.title + " · " + entries().length} />
      <If when={error()}>
        <Line wrap text={error() ?? ""} />
      </If>
      <If when={busy() && !entries().length}>
        <Line dim text={props.ctx.t("Loading…", "加载中…")} />
      </If>
      <If when={!busy() && !error() && !entries().length}>
        <Line dim text={props.ctx.t("No entries.", "暂无条目。")} />
      </If>
      <Each of={entries()} key={(e) => e.id}>
        {(item, i) => (
          <View>
            <If when={!!section(i())}>
              <Line dim text={section(i())} />
            </If>
            <Row
              ctx={props.ctx}
              selected={cursor.current() === i()}
              label={item().label}
              run={() => {
                manage.set("");
                cursor.select(i());
                toggle();
              }}
            />
            <If when={open() === item().id}>
              <Line dim wrap text={item().detail} />
              <If when={group() === "plugins" && !manage() && !!manageable(item().id)}>
                <Press
                  ctx={props.ctx}
                  text={props.ctx.t("Manage", "管理")}
                  run={() => {
                    cursor.select(i());
                    startManage();
                  }}
                />
              </If>
              <If when={manage() === item().id}>
                <View class="flex-row flex-wrap">
                  <Press
                    ctx={props.ctx}
                    text={
                      pending() === "toggle"
                        ? props.ctx.t("Confirm change", "确认修改")
                        : plugin()?.enabled
                          ? props.ctx.t("Disable", "禁用")
                          : props.ctx.t("Enable", "启用")
                    }
                    run={() => write(false)}
                  />
                  <If when={plugin()?.removable}>
                    <Press
                      ctx={props.ctx}
                      text={
                        pending() === "remove"
                          ? props.ctx.t("Confirm removal", "确认移除")
                          : props.ctx.t("Remove", "移除")
                      }
                      run={() => write(true)}
                    />
                  </If>
                  <Press
                    ctx={props.ctx}
                    text={props.ctx.t("Cancel", "取消")}
                    run={() => manage.set("")}
                  />
                </View>
              </If>
            </If>
          </View>
        )}
      </Each>
      <If when={group() === "plugins"}>
        <Press
          ctx={props.ctx}
          text={props.ctx.t("Install…", "安装…")}
          run={() => props.ctx.onScene?.("plugins")}
        />
      </If>
      <If when={props.slot}>
        {(slot) => (
          <Press
            ctx={props.ctx}
            text={props.ctx.t(...slot().configure)}
            run={() => props.ctx.onScene?.(`plugin:${slot().id}`)}
          />
        )}
      </If>
    </View>
  );
}
