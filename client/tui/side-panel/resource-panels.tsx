import { catalog } from "../../../plugins/adapt/catalog";
import { computed, signal, untracked, View } from "nsh";
import { Button, Collapsible, DiffView, Tab, Tabs } from "nsh/base";
import { disclosureTriggerLook } from "../../components/gallery-ui/look/disclosure";
import { patchFor } from "../../components/native/diff-view-card";
import { CELL_HEIGHT } from "../config";
import { bundleSummary, bundleTitle, tuiBundles, tuiGroup } from "../../shared/management";
import { bindSurface, cursorFor, Line, Press, Row, Section, type Surface } from "./surface";

function pathKey(path: string | null) {
  const normalized = (path ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[A-Za-z]:/.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function WorkspacePanel(props: { ctx: Surface }) {
  const cwd = () => props.ctx.store.transcript().cwd;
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
  const cursor = cursorFor(() => files() ? props.ctx.store.filesList().length : registry().length);
  const changes = () => props.ctx.store.transcript().changes.length ? props.ctx.store.transcript().changes : props.ctx.store.gitStatus().changedFiles;
  const diff = signal("");
  const load = (dir: string) => {
    path.set(dir);
    props.ctx.store.filePreview.set(null);
    props.ctx.store.loadWorkspaceFiles(dir);
    cursor.select(0);
  };
  const refresh = () => {
    props.ctx.store.refreshBootstrap();
    props.ctx.store.refreshGit();
    if (files()) load(path());
  };
  // Never request files for an invisible panel or a stale session.
  untracked(() => { props.ctx.store.refreshGit(); props.ctx.store.filePreview.set(null); });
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
    const item = props.ctx.store.filesList()[cursor.current()];
    if (!item) return;
    if (item.isDir) { history.push(path()); load(item.path); }
    else props.ctx.store.openWorkspaceFile(item.path);
  };
  bindSurface(
    props.ctx,
    () => props.ctx.t("↵ open · r refresh · Tab files", "↵ 打开 · r 刷新 · Tab 文件"),
    (key) => {
      if (cursor.move(key)) return true;
      if (key === "r") refresh();
      else if (key === "tab") switchMode();
      else if (key === "enter") open();
      else if (key === "escape" && files() && props.ctx.store.filePreview())
        props.ctx.store.filePreview.set(null);
      else if (key === "escape" && files() && path()) up();
      else return false;
      return true;
    },
  );
  return (
    <View>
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
                label={`${pathKey(cwd()) === pathKey(ws().path) ? "● " : ""}${ws().name} · ${ws().sessions.length}`}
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
        <Each of={props.ctx.store.filesList()} key={(entry) => entry.path}>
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
              <If when={entry().path === props.ctx.store.filePreview()?.path}>
                <Line wrap text={props.ctx.store.filePreview()?.content ?? ""} />
              </If>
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
                  <Line text={`+${file().additions} −${file().deletions} ${file().path}`} />
                </Button>
              </Collapsible>
            );
          }}
        </Each>
      </If>
    </View>
  );
}

export function PluginsPanel(props: { ctx: Surface }) {
  const groups = ["plugins", "skills", "mcp"] as const;
  const group = signal<typeof groups[number]>("plugins");
  const m = () => props.ctx.store.management;
  m().observe(props.ctx.store, () => group() === "plugins" ? "plugins" : group() === "mcp" ? "mcp" : null);
  const error = () => group() === "plugins" ? m().errors().plugins : group() === "mcp" ? m().errors().mcp : undefined;
  const busy = () => group() === "plugins" ? !!m().loading().plugins : group() === "mcp" ? !!m().loading().mcp : false;
  const expanded = signal(false);
  const manageable = (name: string) => m().bundles().find(b => b.name === name && !b.readOnlyReason && tuiGroup(b) !== "base");
  const names = () => ({ plugins: props.ctx.t("Plugins", "插件"), skills: props.ctx.t("Skills", "技能"), mcp: "MCP" });
  const entries = computed(() => {
    if (group() === "skills") return props.ctx.store.skills().map(s => ({ id: s.name, label: `/${s.name}`, detail: s.description }));
    if (group() === "mcp") return [
      ...m().servers().map(server => ({ id: server.id, label: `${server.state === "off" ? "○" : "●"} ${server.name}`,
        detail: [server.raw?.transport, server.state, server.error, m().status().find(s => s.name === server.name)?.status.state].filter(Boolean).join(" · ") })),
      ...m().status().filter(s => !m().servers().some(row => row.name === s.name)).map(s => ({ id: `status:${s.name}`, label: s.name,
        detail: [s.status.state, s.status.lastError, s.status.reason].filter(Boolean).join(" · ") }))];
    const lang = props.ctx.store.settings().lang;
    return tuiBundles(m().bundles()).map(catalog.display).filter(b => tuiGroup(b) !== "base" || expanded()).map(b => ({ id: b.name,
      label: `${b.error ? "✗" : b.readOnlyReason ? "⚠" : b.enabled ? "✓" : "·"} ${bundleTitle(b, lang)} ${b.version ?? ""}`,
      detail: [b.name, bundleSummary(b, lang), b.readOnlyReason, b.error?.code,
        `${props.ctx.t("Rows", "条目")} ${b.rows?.length ?? 0} · ${props.ctx.t("Overrides", "覆盖")} ${b.overrides?.length ?? 0}`].filter(Boolean).join("\n") }));
  });
  const section = (i: number) => {
    if (group() !== "plugins") return "";
    const kind = (index: number) => {
      const row = m().bundles().find(b => b.name === entries()[index]?.id);
      return row && tuiGroup(row);
    };
    const name = kind(i);
    if (!name || kind(i - 1) === name) return "";
    return { extra: props.ctx.t("Installed", "已安装"), experimental: props.ctx.t("Experimental", "实验功能"), base: props.ctx.t("Base", "基础组件") }[name];
  };
  const cursor = cursorFor(() => entries().length);
  const open = signal("");
  const manage = signal("");
  const pending = signal<"remove" | "toggle" | null>(null);
  const pick = (name: typeof groups[number]) => {
    group.set(name);
    open.set(""); manage.set(""); pending.set(null);
    cursor.select(0);
  };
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
      if (key === "tab" || key === "shift+tab")
        pick(groups[(groups.indexOf(group()) + (key === "tab" ? 1 : 2)) % groups.length]);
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
      <Tabs orientation="horizontal" class="flex-row" style={{ height: CELL_HEIGHT }}>
        <Each of={[...groups]}>
          {(g) => (
            <Tab
              testID={`tui-plugin-group-${g()}`}
              focusable={false}
              selected={group() === g()}
              onPress={() => {
                props.ctx.panel.focusPanel();
                pick(g());
              }}
            >
              <Line text={names()[g()]} />
            </Tab>
          )}
        </Each>
      </Tabs>
      <Section ctx={props.ctx} title={`${names()[group()]} · ${entries().length}`} />
      <If when={error()}>
        <Line wrap text={error() ?? ""} />
      </If>
      <If when={busy() && !entries().length}>
        <Line dim text={props.ctx.t("Loading…", "加载中…")} />
      </If>
      <If
        when={
          !busy() &&
          !error() &&
          !entries().length &&
          (group() !== "plugins" || !m().bundles().length)
        }
      >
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
                      danger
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
      <If
        when={
          group() === "plugins" &&
          m()
            .bundles()
            .some((b) => tuiGroup(b) === "base")
        }
      >
        <Press
          ctx={props.ctx}
          text={
            expanded()
              ? props.ctx.t("Collapse base", "折叠基础组件")
              : props.ctx.t("Show base", "显示基础组件")
          }
          run={() => expanded.set(!expanded())}
        />
      </If>
      <If when={group() === "plugins"}>
        <Press
          ctx={props.ctx}
          text={props.ctx.t("Install…", "安装…")}
          run={() => props.ctx.onScene?.("plugins")}
        />
      </If>
      <If when={group() === "mcp"}>
        <Press
          ctx={props.ctx}
          text={props.ctx.t("Configure MCP…", "配置 MCP…")}
          run={() => props.ctx.onScene?.("mcp")}
        />
      </If>
    </View>
  );
}
