import { Slot } from "../../../inject/slots";
import { batch, computed, effect, platform, Scroll, signal, View, type ScrollRef } from "nsh";
import { WorkspaceTab, WorkspaceTabStrip } from "./workspace-tabs";
import { Button, colors, Icon, Spinner, type IconName } from "../../../components/gallery-ui";
import { terminalPane, TerminalScreen } from "../../../components/terminal/screen";
import type { TerminalSessionInfo } from "../../../shared/domain-types";
import { GlassKey } from "../../shell/chrome";
import type { DetailLayout, SessionTab } from "../../shell/detail-layout";
import { agentTab, workspaceSlots } from "../../../inject/workspace";
import { Review } from "../review";
import { Tool } from "../sessions/controls";
import { activeRemote, isSshPath, workspacePath } from "../ssh-workspace/active";
import { terminalsFor } from "../ssh-workspace/terminal-session";
import { SshTerminal } from "../ssh-workspace/terminal";
import { FileGlyph } from "../files/file-tree";
import { Files } from "../files/files";
import { fileOpener } from "../../../components/file-opener";
import { Launcher, BrowserTab, type LaunchTab } from "./launcher";
import { Empty, type DetailData } from "./parts";
import { Context, Progress, Jobs, Subagents } from "./sections";
import { AgentStatus } from "./agent-status";
import { Trajectory } from "./trajectory";

const tabs: Record<string, [IconName, string, string]> = {
  changes: ["diff", "审查", "Review"],
  files: ["file", "文件", "Files"],
  terminal: ["terminal", "终端", "Terminal"],
  browser: ["link", "浏览器", "Browser"],
  trajectory: ["merge", "轨迹", "Trace"],
  progress: ["lists", "进度", "Progress"],
  context: ["layers", "上下文", "Context"],
  jobs: ["clock", "后台任务", "Background tasks"],
  subagents: ["person", "子代理", "Subagents"],
  new: ["search", "新标签页", "New tab"],
};
const isPlugin = (tab: LaunchTab) => tab.startsWith("plugin:");
const isSection = (tab: LaunchTab): tab is SessionTab =>
  !isPlugin(tab) && !["browser", "new", "terminal"].includes(tab);

export function DesktopWorkspace(p: {
  model: DetailData;
  details: DetailLayout;
  showPrompt: (seq: number) => void;
}) {
  const { store, t } = p.model,
    d = p.details;
  const zoomLabel = () =>
    d.maximized() ? t("还原工作区", "Restore pane") : t("展开工作区", "Maximize pane");
  const url = signal(""),
    siteTitle = signal("");
  const filename = signal("");
  const selection = fileOpener(store)?.selection;
  const slot = (tab: LaunchTab) => workspaceSlots(store).find((item) => item.tab === tab);
  const display = (tab: LaunchTab) => slot(tab)?.display ?? tabs[tab] ?? tabs.new;
  const label = (tab: LaunchTab) =>
    tab === "files" && filename()
      ? filename().split("/").at(-1)!
      : tab === "browser" && siteTitle()
        ? siteTitle()
        : t(display(tab)[1], display(tab)[2]);
  const current = computed<LaunchTab>(
    () => d.workspaceRequest()?.tab ?? (d.terminalMode() ? "terminal" : d.desktopSection()),
  );
  const opened = d.desktopTabs;
  const waiting = () =>
    !platform.desktop &&
    !(current() === "files" && selection?.()) &&
    (current() === "new" || isSection(current())) &&
    (store.syncError() || (store.syncing() && !store.transcript().turns.length));
  const visible = computed<LaunchTab[]>(() =>
    opened().includes(current()) ? opened() : [...opened(), current()],
  );
  const instances = signal<
    {
      tab: LaunchTab;
      key: string;
      title: string;
      initialValue?: string;
      resourceId?: string;
      agent?: { parentSessionId: string; childSessionId: string };
    }[]
  >([]);
  const selectedInstance = signal("");
  let sequence = 0;
  const newInstance = (tab: LaunchTab, initialValue?: string, resourceId?: string) => {
    const key = tab + "-" + ++sequence;
    instances.update((list) => [
      ...list,
      { tab, key, title: label(tab), initialValue, resourceId },
    ]);
    selectedInstance.set(key);
  };
  function openRequested(request: NonNullable<ReturnType<typeof d.workspaceRequest>>) {
    if (request.resourceId && slot(request.tab)?.resources) {
      const existing = instances().find(
        (i) => i.tab === request.tab && i.resourceId === request.resourceId,
      );
      if (existing) selectedInstance.set(existing.key);
      else newInstance(request.tab, undefined, request.resourceId);
    } else if (request.agentId) {
      if (request.instanceKey !== selectedInstance() || !request.instanceKey)
        openAgent(request.agentId);
    } else if (!request.instanceKey || !instances().some((i) => i.tab === request.tab))
      newInstance(request.tab, request.initialValue);
  }
  effect(() => {
    const request = d.workspaceRequest();
    if (!request || !isPlugin(request.tab)) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && request === d.workspaceRequest()) openRequested(request);
    });
    return () => {
      cancelled = true;
    };
  });
  // A disconnected project is still remote. Its tabs must never resolve to
  // the app's local terminal list, even while the connection is changing.
  const cwd = computed(() => workspacePath(store));
  const ssh = () => isSshPath(cwd());
  const remote = computed(() => (ssh() ? terminalsFor(activeRemote(cwd())) : undefined));
  const terminals = () => (ssh() ? (remote()?.tabs() ?? []) : store.terminals());
  const selectedId = () => (ssh() ? remote()?.selected() : store.selectedTerminalId());
  const selectTerminal = (id: string | null) =>
    ssh() ? remote()?.selected.set(id) : store.selectedTerminalId.set(id);
  const activeTerminal = computed(
    () => terminals().find((item) => item.id === selectedId()) ?? terminals()[0],
  );
  const terminalShown = () => d.shown() && current() === "terminal";
  // Opening the terminal from Overview or a command reuses the active shell.
  // Only the launcher's New Terminal action requests another one.
  effect(() => {
    const group = remote();
    if (!group || !terminalShown() || group.tabs().length) return;
    const pending = setTimeout(() => {
      if (group === remote() && terminalShown() && !group.tabs().length)
        group.spawn(label("terminal"));
    }, 0);
    return () => clearTimeout(pending);
  });
  const entries = computed(() =>
    visible().flatMap<{ tab: LaunchTab; key: string; id: string }>((tab) =>
      isPlugin(tab)
        ? instances()
            .filter((item) => item.tab === tab)
            .map((item) => ({ tab, key: item.key, id: "" }))
        : tab === "terminal" && terminals().length
          ? terminals().map((item) => ({ tab, key: "terminal-" + item.id, id: item.id }))
          : [{ tab, key: String(tab), id: "" }],
    ),
  );
  let scroller: ScrollRef | undefined;
  const activate = (tab: LaunchTab) =>
    batch(() => {
      // In a draft the terminal can be the only reason the panel is open.
      const leavingTerminal = tab !== "terminal" && d.terminalMode() && d.shown();
      const list = visible().filter((id) => id !== "new" || tab === "new");
      if (!list.includes(tab)) list.push(tab);
      opened.set(list);
      d.desktopSection.set(tab);
      if (tab === "terminal") {
        if (!d.terminalMode()) {
          if (!ssh()) store.ensureTerminal();
          d.openTerminal();
        }
      } else {
        d.terminalMode.set(false);
      }
      const instanceKey = isPlugin(tab) ? selectedInstance() : undefined;
      const instance = instances().find((item) => item.key === instanceKey && item.tab === tab);
      d.workspaceRequest.set({ tab, instanceKey, agentId: instance?.agent?.childSessionId });
      if (leavingTerminal && !d.shown()) d.open();

      if (list.at(-1) === tab) scroller?.scrollToEnd({ animated: false });
    });
  const close = (tab: LaunchTab) => {
    if (tab === "files") selection?.set(null);
    const before = visible(),
      remaining = before.filter((id) => id !== tab);
    if (!remaining.length) {
      batch(() => {
        d.close();
        opened.set([]);
        d.desktopSection.set("new");
        d.workspaceRequest.set(null);
      });
      return;
    }
    batch(() => {
      if (current() === tab)
        activate(remaining[Math.min(before.indexOf(tab), remaining.length - 1)]);
      opened.set(remaining);
    });
    if (tab === "files") filename.set("");
    if (tab === "browser") {
      siteTitle.set("");
      url.set("");
    }
  };
  const closeInstance = (tab: LaunchTab, key: string) =>
    batch(() => {
      const list = instances().filter((item) => item.key !== key);
      const next = list.filter((item) => item.tab === tab).at(-1);
      if (!next) close(tab);
      else if (selectedInstance() === key) {
        selectedInstance.set(next.key);
        if (current() === tab) activate(tab);
      }
      instances.set(list);
    });
  effect(() => {
    const removed = instances().filter((item) => !slot(item.tab));
    if (!removed.length) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      for (const item of removed) if (!slot(item.tab)) closeInstance(item.tab, item.key);
    });
    return () => {
      cancelled = true;
    };
  });
  effect(() => {
    const target = d.dismissedResource();
    if (!target) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || target !== d.dismissedResource()) return;
      d.dismissedResource.set(null);
      for (const item of instances())
        if (item.tab === target.tab && item.resourceId === target.id)
          closeInstance(item.tab, item.key);
    });
    return () => {
      cancelled = true;
    };
  });
  function openAgent(id: string) {
    const tab = agentTab(store);
    const agent = store.transcript().subagents.find((a) => a.id === id);
    if (!tab || !agent || !agent.parentId || agent.id === store.activeSessionId())
      return activate("subagents");
    const key = "agent:" + id;
    batch(() => {
      if (!instances().some((s) => s.key === key))
        instances.update((list) => [
          ...list,
          {
            tab,
            key,
            title: agent.role || agent.name || id,
            agent: { parentSessionId: agent.parentId!, childSessionId: id },
          },
        ]);
      selectedInstance.set(key);
      activate(tab);
    });
  }
  const launch = (tab: LaunchTab) =>
    batch(() => {
      if (isPlugin(tab)) newInstance(tab);
      activate(tab);
    });
  const spawn = (shell?: string) => {
    if (ssh())
      return batch(() => {
        remote()?.spawn(label("terminal"));
        activate("terminal");
      });
    const item = store.call<TerminalSessionInfo>("terminal/create", {
      shell,
      cwd: cwd() ?? undefined,
    });
    if (!item) return;
    batch(() => {
      store.terminals.update((list) => [...list, item]);
      store.selectedTerminalId.set(item.id);
      activate("terminal");
    });
  };
  const closeTerminal = (id: string) => {
    const list = terminals(),
      index = list.findIndex((item) => item.id === id);
    if (index < 0 || (!ssh() && !store.call("terminal/close", { id }))) return;
    const next = list[index + 1] ?? list[index - 1];
    batch(() => {
      if (!next) close("terminal");
      if (activeTerminal()?.id === id) selectTerminal(next?.id ?? null);
      if (ssh()) remote()?.close(id);
      else store.terminals.update((items) => items.filter((item) => item.id !== id));
    });
  };
  const browse = (dest: string) => {
    url.set(dest);
    siteTitle.set("");
    activate("browser");
  };
  return (
    <View
      testID="session-detail"
      style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: colors.background }}
    >
      <Slot
        name="sidebar.right.tab.menu.item"
        store={store}
        owner={{ tab: current(), open: launch }}
      />
      <WorkspaceTabStrip
        label={t("工作区标签", "Workspace tabs")}
        wide={d.wide()}
        entries={entries()}
        bindScroll={(ref) => {
          scroller = ref;
        }}
        renderTab={(entry) => {
          const tab = () => entry().tab;
          const term = () => terminals().find((item) => item.id === entry().id);
          const title = () =>
            instances().find((item) => item.key === entry().key)?.title ||
            term()?.title ||
            term()?.shell ||
            label(tab());
          const resourceIcon = () =>
            slot(tab())?.resources?.renderIcon({
              store,
              id: instances().find((item) => item.key === entry().key)?.resourceId,
              size: 16,
              tint: selected() ? colors.text : colors.muted,
            });
          const agentId = () =>
            instances().find((item) => item.key === entry().key)?.agent?.childSessionId;
          const status = () =>
            store.transcript().subagents.find((a) => a.id === agentId())?.status ?? "idle";
          const selected = () =>
            current() === tab() &&
            (!isPlugin(tab()) || selectedInstance() === entry().key) &&
            (!entry().id || entry().id === activeTerminal()?.id);
          return (
            <Slot
              name="sidebar.right.pane.tab.title"
              store={store}
              entryKey={tab()}
              owner={{ tab: tab(), title: title(), selected: selected() }}
            >
              <WorkspaceTab
                testID={"detail-tab-" + entry().key}
                selected={selected()}
                title={title()}
                maxWidth={entry().id ? 240 : 188}
                onPress={() => {
                  if (isPlugin(tab())) selectedInstance.set(entry().key);
                  if (entry().id) selectTerminal(entry().id);
                  activate(tab());
                }}
                icon={
                  <If
                    when={tab() === "files" && filename()}
                    else={
                      <If
                        when={agentId()}
                        else={
                          <If
                            when={!!slot(tab())?.resources}
                            else={
                              <Icon
                                name={
                                  tab() === "browser" && d.browserProgress()
                                    ? "browser-pointer"
                                    : display(tab())[0]
                                }
                                size={15}
                                tint={selected() ? colors.text : colors.muted}
                              />
                            }
                          >
                            {resourceIcon}
                          </If>
                        }
                      >
                        <AgentStatus status={status()} />
                      </If>
                    }
                  >
                    <FileGlyph path={filename()} />
                  </If>
                }
                close={{
                  testID: "detail-close-" + entry().key,
                  label: remote()
                    ?.tabs()
                    .find((item) => item.id === entry().id)
                    ?.tmux()
                    ? t("断开终端并保留 tmux 会话", "Detach and keep the tmux session")
                    : entry().id
                      ? t("关闭终端", "Close terminal")
                      : t("关闭标签页", "Close tab"),
                  onPress: () =>
                    isPlugin(tab())
                      ? closeInstance(tab(), entry().key)
                      : entry().id
                        ? closeTerminal(entry().id)
                        : close(tab()),
                }}
              />
            </Slot>
          );
        }}
        add={
          <Tool
            testID="workspace-new-tab"
            name="plus"
            label={t("新标签页", "New tab")}
            onPress={() => activate("new")}
          />
        }
        trailing={
          <If
            when={d.wide()}
            else={
              <Tool
                testID="workspace-close"
                name="close"
                label={t("关闭", "Close")}
                onPress={d.close}
              />
            }
          >
            <GlassKey
              label={zoomLabel()}
              icon={d.maximized() ? "restore-pane" : "maximize-pane"}
              action={() => d.setMaximized(!d.maximized())}
            />
          </If>
        }
      />
      <Slot
        name="sidebar.right.pane.tab"
        store={store}
        entryKey={current()}
        owner={{ tab: current(), open: launch }}
      />
      <If when={d.shown() && !waiting() && current() === "new"}>
        <Slot name="sidebar.right.tab.guide.actions" store={store} owner={{ open: launch }} />
        <Slot
          name="sidebar.right.tab.guide.entry"
          store={store}
          entryKey={"new"}
          owner={{ open: launch }}
        />
        <Slot name="sidebar.right.tab.guide" store={store} owner={{ open: launch, browse }}>
          <Launcher
            openAgent={openAgent}
            model={p.model}
            open={launch}
            spawn={spawn}
            localShells={!ssh()}
            browse={browse}
          />
        </Slot>
      </If>
      <If when={visible().includes("changes")}>
        <View style={{ flex: 1, display: !waiting() && current() === "changes" ? "flex" : "none" }}>
          <Review
            model={p.model}
            active={d.shown() && !waiting() && current() === "changes"}
            onQuote={() => {
              d.setMaximized(false);
              if (!d.wide()) d.close();
            }}
          />
        </View>
      </If>
      <If when={ssh() && visible().includes("terminal")}>
        <View
          testID="terminal-pane"
          style={{ ...terminalPane, display: terminalShown() ? "flex" : "none" }}
        >
          <If when={!remote()}>
            <Empty icon="terminal" title={t("连接已断开", "Disconnected")} />
          </If>
          {/* Keep the native scrollback and selection when switching tabs. */}
          <Each of={remote()?.tabs() ?? []} key={(item) => item.remote.id + ":" + item.id}>
            {(session) => {
              const active = () => terminalShown() && activeTerminal() === session();
              return (
                <View style={{ flex: 1, minHeight: 0, display: active() ? "flex" : "none" }}>
                  <SshTerminal store={store} session={session()} active={active()} />
                </View>
              );
            }}
          </Each>
        </View>
      </If>
      <If when={terminalShown() && !ssh()}>
        <View testID="terminal-pane" style={terminalPane}>
          <Each
            of={store.terminals().filter((item) => item.id === activeTerminal()?.id)}
            key={(item) => item.id}
          >
            {(session) => (
              <TerminalScreen
                store={store}
                session={session}
                compact={!platform.desktop}
                embedded
              />
            )}
          </Each>
          <If when={!activeTerminal()}>
            <Tool
              name="plus"
              label={t("新建终端", "New terminal")}
              onPress={() => activate("new")}
            />
          </If>
        </View>
      </If>
      <If when={visible().includes("browser")}>
        <View style={{ flex: 1, display: current() === "browser" ? "flex" : "none" }}>
          <BrowserTab
            model={p.model}
            progress={d.browserProgress()}
            url={url()}
            title={(v) => siteTitle.set(v)}
            active={d.shown() && current() === "browser"}
            onAttach={() => {
              d.setMaximized(false);
              if (!d.wide()) d.close();
            }}
          />
        </View>
      </If>
      <Each of={instances().filter((item) => slot(item.tab))} key={(item) => item.key}>
        {(instance) => {
          const { tab, key, initialValue, resourceId, agent, title } = instance();
          const selected = () => current() === tab && selectedInstance() === key;
          const content = slot(tab)?.render({
            model: p.model,
            initialValue,
            resourceId,
            agent,
            bindResource: (id) =>
              instances.update((list) =>
                list.map((item) => (item.key === key ? { ...item, resourceId: id } : item)),
              ),
            agentTitle: agent ? title : undefined,
            active: () => d.shown() && selected(),
            title: (value) =>
              instances.update((list) =>
                list.map((item) => (item.key === key ? { ...item, title: value } : item)),
              ),
            revealMain: () => {
              d.setMaximized(false);
              if (!d.wide()) d.close();
            },
          });
          return (
            <View style={{ flex: 1, minHeight: 0, display: selected() ? "flex" : "none" }}>
              {content}
            </View>
          );
        }}
      </Each>
      <If when={visible().includes("files")}>
        <View style={{ flex: 1, display: !waiting() && current() === "files" ? "flex" : "none" }}>
          <Slot name="sidebar.right.tab.files.actions" store={store} owner={{ name: filename() }} />
          <Files
            model={p.model}
            selection={selection}
            active={d.shown() && !waiting() && current() === "files"}
            title={(v) => filename.set(v)}
            onQuote={() => {
              d.setMaximized(false);
              if (!d.wide()) d.close();
            }}
          />
        </View>
      </If>
      <If
        when={
          !waiting() && isSection(current()) && current() !== "changes" && current() !== "files"
        }
      >
        <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 14 }}>
          <If when={current() === "trajectory"}>
            <Trajectory model={p.model} showPrompt={p.showPrompt} />
          </If>
          <If when={current() === "progress"}>
            <Progress model={p.model} />
          </If>
          <If when={current() === "context"}>
            <Context model={p.model} />
          </If>
          <If when={current() === "subagents"}>
            <Subagents openAgent={agentTab(store) ? openAgent : undefined} model={p.model} />
          </If>
          <If when={current() === "jobs"}>
            <Jobs model={p.model} />
          </If>
        </Scroll>
      </If>
      <If when={waiting()}>
        <Scroll style={{ flex: 1 }} contentStyle={{ alignItems: "center", padding: 16 }}>
          <If
            when={store.syncError()}
            else={
              <View testID="detail-syncing">
                <Spinner size={18} tint={colors.muted} />
              </View>
            }
          >
            <Empty
              icon="diagnostics"
              title={t("同步失败", "Sync failed")}
              hint={store.syncError()}
            />
            <Button
              variant="secondary"
              label={t("重试", "Retry")}
              onPress={() => store.refreshActiveTranscript()}
            />
          </If>
        </Scroll>
      </If>
    </View>
  );
}
