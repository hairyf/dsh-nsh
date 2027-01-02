import { Actions, Entry, Note } from "../../../../../client/app/pages/layout";
import { Flag } from "../../../../../client/app/features/providers/controls";
import { AvatarEditor } from "./detail-avatar";
import { drawerCopy } from "./detail-copy";
import { cleanup, effect, Image, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton } from "nsh/base";
import { Button, colors, iconButtonLook } from "../../../../../client/components/gallery-ui";
import { TitleInsets, titleBarHeight } from "../../../../../client/app/shell/chrome";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { Avatar } from "../avatar/avatar";
import { Folder } from "../sidebar/folder";
import { Management } from "../settings/management";
import { UsagePanel, MemoryPanel, MemoryRow } from "./detail-history";
import { detailHeaderInset, NewTab, SideStrip, SideChat, sideChats } from "./detail-side";
import { ToolPanes } from "./panel-tools";
import { workerKey, workerId } from "./panel-tabs";
import { GroupMode, GroupMembers, GroupTodos, roomSubtitle } from "./detail-group";
import { InlineText, EngineSettings, About, Privacy } from "./detail-settings";
import { Schedules } from "./detail-schedules";
import { TaskBoard } from "./task-board";
import { WorkerPanel } from "./workers";
import { teamRouting } from "../../shared/worker";
import { gear, runStatsOf, usageOf, currentPart, type RunStats } from "./detail-data";
import { RunMode } from "./detail-model";
import { supportsRouting, WorkMode } from "../settings/work-mode";
import { botEngineOf, permissionOptions } from "../selectors/selector-data";
import type { DetailsProps } from "../contracts";

const row = { flexDirection: "row", alignItems: "center", gap: 4 } as const;
const toolbar = { ...row, minHeight: 52, paddingHorizontal: detailHeaderInset } as const;
type Page = "memory" | "usage" | "schedules";

// details-drawer.js keeps identity and tabs outside the scrolling body. A
// settings route replaces that entire body, but not the panel's tab strip.
export function Details(p: DetailsProps) {
  const { t, api } = p.chat;
  const insets = TitleInsets();
  const titleRow = () => !!p.docked && !strip();
  const bar = () =>
    titleRow()
      ? {
          ...row,
          minHeight: titleBarHeight(),
          paddingLeft: p.fullWidth ? insets.left() : detailHeaderInset,
          paddingRight: insets.right(),
          gap: 6,
        }
      : toolbar;
  const target = () => p.chat.target;
  const bot = target().kind === "bot",
    room = target().kind === "room";
  const editing = signal(false);
  const started = signal<string>();
  const settings = signal(!!p.initialSettings),
    page = signal<Page | null>(null),
    side = p.tools.selected;
  const stats = signal<RunStats | undefined>(undefined),
    working = signal(false),
    error = signal("");
  const copy = drawerCopy(t);
  const summary = () => runStatsOf(stats(), copy);
  const parts = () => [...new Set([currentPart(target()), ...(target().parts ?? [])])];
  const projections = signal<Record<string, { values?: RunStats }>>({});
  const usage = () => {
    const current = stats(),
      ids = parts();
    if (bot && ids.length > 1 && !Object.keys(projections()).length) return "";
    const projectionsBySession = current?.tokenUsage
      ? { ...projections(), [ids[0]]: { values: current } }
      : projections();
    return usageOf({ projectionsBySession }, ids, copy);
  };
  const blocked = () => p.busy || working() || p.chat.readOnly;
  const canStartWorker = () =>
    workers() && bot && target().workMode === "router" && !p.chat.readOnly;
  const workers = () =>
    teamRouting(p.chat.team) &&
    (target().workMode === "router" || !!target().workers?.length || p.worker() !== undefined);
  const strip = () =>
    p.tools.tabs().length > 0 || workers() || (bot && sideChats(p.chat).length > 0);
  const active = () =>
    p.worker() !== undefined && workers()
      ? workerKey(p.worker()!)
      : p.tools.find(side()) || sideChats(p.chat).some((chat) => chat.id === side())
        ? side()
        : "";
  function selectTab(id: string) {
    p.tools.cancelPending();
    p.worker.set(workerId(id));
    side.set(id);
  }
  let part = currentPart(target());
  let closed = false,
    request = 0,
    lastScope = "";
  cleanup(() => {
    p.tools.cancelPending();
    closed = true;
    request++;
  });
  function readStats() {
    if ((!bot && !room) || closed) return;
    const mine = ++request;
    const ids = new Set(parts());
    // session/list returns projection hints for every part in a single read.
    // Keep only this drawer's counters; do not retain other sessions or messages.
    if (room || ids.size > 1) {
      void p.chat.store
        .requestAsync<{ items: { sessionId: string; projections?: { values?: RunStats } }[] }>(
          "dsh/rpc",
          { method: "session/list", args: { _request: {} } },
        )
        .then((list) => {
          if (mine !== request) return;
          const result: Record<string, { values?: RunStats }> = {};
          for (const item of list.items) {
            if (ids.has(item.sessionId) && item.projections?.values?.tokenUsage)
              result[item.sessionId] = {
                values: { tokenUsage: item.projections.values.tokenUsage },
              };
          }
          projections.set(result);
        })
        .catch(() => {});
    }
    if (!bot) return;
    void api.call<RunStats>("run-stats", { botId: target().id }).then(
      (value) => {
        if (mine === request) stats.set(value);
      },
      () => {},
    );
  }
  effect(() => {
    if (!p.chat.details()) {
      p.tools.cancelPending();
      request++;
      lastScope = "";
      return;
    }
    if (active()) return;
    const scope = JSON.stringify([target().id, parts(), p.running, target().latestTurn]);
    if (scope !== lastScope) {
      lastScope = scope;
      if (part !== currentPart(target())) {
        part = currentPart(target());
        stats.set(undefined);
        projections.set({});
      }
      readStats();
    }
  });
  async function run(change: () => Promise<unknown>) {
    if (blocked() || closed) return;
    working.set(true);
    error.set("");
    try {
      await change();
      if (!closed) await p.chat.refresh();
    } catch (e) {
      if (!closed) error.set(String(e));
    } finally {
      if (!closed) working.set(false);
    }
  }
  function update(patch: Parameters<typeof api.update>[1]) {
    return run(() => api.update(target(), patch));
  }
  function back() {
    if (page()) page.set(null);
    else if (settings()) settings.set(false);
    else p.close();
    error.set("");
  }
  // A native sheet receives Android Back before the screen's BackHandler.
  cleanup(p.bindBack(() => (p.worker() ? p.worker.set("") : active() ? p.close() : back())));
  async function saveSelection(patch: Parameters<typeof api.update>[1]) {
    if (blocked() || closed) return false;
    working.set(true);
    try {
      await api.update(target(), patch);
      if (!closed) await p.chat.refresh();
    } finally {
      if (!closed) working.set(false);
    }
  }
  const label = () => {
    switch (page()) {
      case "memory":
        return t("记忆", "Memory");
      case "usage":
        return t("用量明细", "Usage details");
      case "schedules":
        return t("定时任务", "Scheduled tasks");
      default:
        return room ? t("群设置", "Group settings") : t("设置", "Settings");
    }
  };
  function refresh() {
    p.refresh();
    p.chat.refresh();
    readStats();
  }
  const role = () =>
    [target().role, target().main ? t("主 Bot", "Main Bot") : ""].filter(Boolean).join(" · ") ||
    t("Bot", "Bot");
  const memory = () => p.chat.team.memory !== false;
  const name = () => (room && !target().named ? "" : target().name);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={strip()}>
        <SideStrip
          docked={p.docked}
          startInset={p.fullWidth ? insets.left() : undefined}
          tools={p.tools}
          chat={p.chat}
          workers={workers()}
          started={started()}
          active={active()}
          select={selectTab}
          newWorker={canStartWorker() ? () => selectTab(workerKey("@new")) : undefined}
          close={p.close}
        />
      </If>
      <If when={p.chat.details() && workers() && p.worker() !== undefined}>
        <WorkerPanel
          chat={p.chat}
          selection={p.worker}
          started={(worker) => {
            started.set(worker.id);
            p.worker.set(worker.id);
          }}
        />
      </If>
      <ToolPanes
        tools={p.tools}
        active={!p.chat.details() || p.chat.suspended?.() ? "" : active()}
        select={selectTab}
        attached={() => {
          if (p.chat.compact) p.close();
        }}
      />
      <Each
        of={p.chat.details() && active() && !p.tools.find(active()) && p.worker() === undefined ? [active()] : []}
        key={(id) => id}
      >
        {(id) => <SideChat id={id()} chat={p.chat} />}
      </Each>
      <If when={p.chat.details() && !active()}>
        <If when={settings() || page() !== null}>
          <View desktop={{ windowDrag: titleRow() }} style={bar()}>
            <Button
              variant="ghost"
              icon="back"
              testID="bot-detail-back"
              label={label()}
              onPress={back}
            />
            <View style={{ flex: 1 }} />
            <If when={!strip() && !p.docked}>
              <Tool
                name="close"
                label={t("关闭详情", "Close details")}
                testID="bot-close-details"
                onPress={p.close}
              />
            </If>
          </View>
        </If>
        <If when={!settings() && !page()}>
          <View
            desktop={{ windowDrag: titleRow() }}
            style={{ ...bar(), justifyContent: "flex-end" }}
          >
            <If when={bot || room}>
              <NativeButton
                {...iconButtonLook()}
                accessibilityLabel={
                  room ? t("群设置", "Group settings") : t("编辑 Bot", "Edit Bot")
                }
                testID="bot-edit-settings"
                onPress={() => settings.set(true)}
              >
                <Image src={gear(colors.muted)} style={{ width: 16, height: 16 }} />
              </NativeButton>
            </If>
            <If when={!strip() && (bot || (room && !!p.tools.available().length))}>
              <NewTab tools={p.tools} chat={p.chat} selected={selectTab} />
            </If>
            <If when={!strip() && !p.docked}>
              <Tool
                name="close"
                label={t("关闭详情", "Close details")}
                testID="bot-close-details"
                onPress={p.close}
              />
            </If>
          </View>
          <View style={{ alignItems: "center", paddingTop: 8, paddingHorizontal: 16 }}>
            <Avatar target={target()} team={p.chat.team} size={64} main={false} />
            <View style={{ height: 12 }} />
            <If
              when={editing()}
              else={
                <NativeButton
                  disabled={blocked() || (!bot && !room)}
                  accessibilityLabel={t("重命名 ", "Rename ") + target().name}
                  onPress={() => editing.set(true)}
                >
                  <Text
                    style={{
                      fontSize: 17,
                      lineHeight: 24,
                      fontWeight: "500",
                      textAlign: "center",
                      color: colors.text,
                      numberOfLines: 1,
                    }}
                  >
                    {target().name}
                  </Text>
                </NativeButton>
              }
            >
              <InlineText
                center
                autoFocus
                done={() => editing.set(false)}
                id="bot-rename"
                label={t("名字", "Name")}
                value={name()}
                placeholder={target().name}
                required={bot}
                max={room ? 60 : 40}
                disabled={blocked() || (!bot && !room)}
                save={(name) => update({ name })}
              />
            </If>
            <If when={bot && (!p.chat.readOnly || !!target().role)}>
              <View style={{ height: 4 }} />
              <InlineText
                center
                role
                id="bot-label"
                label={t("标签", "Label")}
                placeholder={t("添加标签", "Add a label")}
                max={24}
                value={target().role ?? ""}
                disabled={blocked()}
                save={(role) => update({ role })}
              />
            </If>
            <If when={room}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{roomSubtitle(p.chat)}</Text>
            </If>
          </View>
        </If>
        <If when={!!error()}>
          <Text style={{ color: colors.danger, paddingHorizontal: 16 }}>{error()}</Text>
        </If>
        <If when={page() === "memory" || page() === "usage" || page() === "schedules"}>
          <Scroll keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
            <View style={{ padding: 16 }}>
              <If when={page() === "memory"}>
                <MemoryPanel chat={p.chat} />
              </If>
              <If when={page() === "usage"}>
                <UsagePanel chat={p.chat} />
              </If>
              <If when={page() === "schedules"}>
                <Schedules chat={p.chat} />
              </If>
            </View>
          </Scroll>
        </If>
        <Each of={!page() ? [settings() ? "settings" : "overview"] : []} key={(v) => v}>
          {() => (
            <Scroll keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
              <View
                style={{
                  paddingTop: 20,
                  paddingHorizontal: 16,
                  paddingBottom: 16,
                  gap: 20,
                }}
              >
                <If when={settings()}>
                  <View style={{ ...row, gap: 12 }}>
                    <AvatarEditor chat={p.chat} disabled={blocked()} run={run} />
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text
                        style={{
                          fontSize: 17,
                          fontWeight: "600",
                          lineHeight: 24,
                          color: colors.text,
                          numberOfLines: 1,
                        }}
                      >
                        {target().name}
                      </Text>
                      <Text style={{ fontSize: 13, color: colors.muted }}>
                        {room ? roomSubtitle(p.chat) : role()}
                      </Text>
                    </View>
                  </View>
                  <View style={{ gap: 12 }}>
                    <View style={{ gap: 6 }}>
                      <Note text={t("名字", "Name")} />
                      <InlineText
                        id="bot-edit-name"
                        label={t("名字", "Name")}
                        value={name()}
                        placeholder={room ? t("按成员命名", "Name after members") : "Bob"}
                        required={bot}
                        max={room ? 60 : 40}
                        disabled={blocked()}
                        save={(name) => update({ name })}
                      />
                    </View>
                    <If when={bot}>
                      <View style={{ gap: 6 }}>
                        <Note text={t("标签", "Label")} />
                        <InlineText
                          id="bot-role"
                          label={t("标签", "Label")}
                          placeholder={t("研究、管理…", "Research, admin…")}
                          max={24}
                          value={target().role ?? ""}
                          disabled={blocked()}
                          save={(role) => update({ role })}
                        />
                      </View>
                    </If>
                  </View>
                </If>
                <If when={bot && !settings() && !!summary().length}>
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 18,
                      color: colors.muted,
                      textAlign: "center",
                      marginTop: -6,
                    }}
                  >
                    {summary()
                      .map((entry) => entry.text)
                      .join(" · ")}
                  </Text>
                </If>
                <If when={room}>
                  <If
                    when={settings() || !!target().notice}
                    else={
                      <If when={!p.chat.readOnly}>
                        <Button
                          variant="ghost"
                          label={t("在群设置中添加公告", "Add a notice in group settings")}
                          onPress={() => settings.set(true)}
                        />
                      </If>
                    }
                  >
                    <View style={{ gap: 6 }}>
                      <Note text={t("群公告", "Group notice")} />
                      <About
                        settings={settings()}
                        chat={p.chat}
                        id="bot-description"
                        multiline
                        max={2000}
                        label={t("群公告", "Group notice")}
                        placeholder={copy(
                          "Shared instructions every member reads before speaking…",
                        )}
                        value={target().notice ?? ""}
                        disabled={blocked()}
                        save={(notice) => update({ notice })}
                      />
                    </View>
                  </If>
                  <If when={!settings()}>
                    <GroupTodos chat={p.chat} disabled={blocked()} run={run} />
                    <GroupMembers chat={p.chat} disabled={blocked()} run={run} settings={false} />
                    <TaskBoard chat={p.chat} disabled={blocked()} refreshChat={p.refresh} />
                  </If>
                  <GroupMode
                    chat={p.chat}
                    disabled={blocked()}
                    save={(mode) => saveSelection({ mode })}
                    settings={settings()}
                  />
                  <If when={!settings() && !!target().permission}>
                    <View style={{ gap: 6 }}>
                      <Note text={t("权限", "Permissions")} />
                      <Text style={{ color: colors.text }}>
                        {permissionOptions(
                          p.chat.team.permissions,
                          true,
                          target().permission ?? "",
                          t,
                        ).find((item) => item.id === target().permission)?.label ??
                          target().permission}
                      </Text>
                    </View>
                  </If>
                </If>
                <If when={bot || (room && settings())}>
                  <RunMode chat={p.chat} disabled={blocked()} />
                  <If when={bot && settings() && !botEngineOf(target())}>
                    <If when={supportsRouting(p.chat.team)}>
                      <WorkMode
                        {...p.chat}
                        existing
                        mode={target().workMode}
                        model={target().workerModel}
                        disabled={blocked()}
                        pickMode={(workMode) => update({ workMode, changeWorkMode: true })}
                        pickModel={(model) => saveSelection({ workerModel: model || null })}
                      />
                    </If>
                    <EngineSettings chat={p.chat} disabled={blocked()} />
                  </If>
                </If>
                <If when={room || bot}>
                  <If when={bot || settings()}>
                    <Folder
                      t={t}
                      api={api}
                      kind={room ? "room" : "bot"}
                      current={target().workDir}
                      extraDirs={target().extraDirs}
                      disabled={blocked()}
                      pick={(workDir) => saveSelection({ workDir })}
                      commit={room || !target().private ? (next) => saveSelection(next) : undefined}
                    />
                  </If>
                  <If when={room && settings()}>
                    <GroupMembers chat={p.chat} disabled={blocked()} run={run} settings />
                  </If>
                  <If when={bot && settings()}>
                    <Privacy chat={p.chat} disabled={blocked()} update={update} />
                  </If>
                  <If when={bot && (settings() || !!target().instructions || !p.chat.readOnly)}>
                    <View style={{ gap: 6 }}>
                      <Note text={settings() ? t("说明", "Instructions") : t("关于", "About")} />
                      <About
                        settings={settings()}
                        chat={p.chat}
                        id="bot-description"
                        multiline
                        label={t("说明", "Instructions")}
                        placeholder={t("这个 Bot 负责什么…", "What this Bot is responsible for…")}
                        value={target().instructions ?? ""}
                        disabled={blocked()}
                        save={(instructions) => update({ instructions })}
                      />
                    </View>
                  </If>
                  <View style={{ gap: 2 }}>
                    <If when={memory()}>
                      <MemoryRow chat={p.chat} open={() => page.set("memory")} />
                    </If>
                    <If when={bot && (settings() || !!usage())}>
                      <Entry
                        icon="stocks"
                        title={t("用量明细", "Usage details")}
                        detail={usage()}
                        testID="bot-usage"
                        onPress={() => page.set("usage")}
                      />
                    </If>
                    <If when={room && !settings() && !!usage()}>
                      <Note text={t("用量", "Usage") + " · " + usage()} />
                    </If>
                    <If when={bot}>
                      <Schedules chat={p.chat} open={() => page.set("schedules")} />
                    </If>
                  </View>
                </If>
                <If when={settings() || (!bot && !room)}>
                  <View style={{ gap: 12 }}>
                    <Note text={t("会话管理", "Chat management")} />
                    <If when={bot && !target().private}>
                      <View testID="bot-main">
                        <Flag
                          label={t("主机器人", "Main Bot")}
                          value={!!target().main}
                          disabled={
                            blocked() ||
                            (!!target().main && (p.chat.team.mainBotIds?.length ?? 1) === 1)
                          }
                          change={(value) => run(() => api.main(target().id, value))}
                        />
                      </View>
                    </If>
                    <If when={(bot || room) && p.chat.team.mainBotId !== target().id}>
                      <View testID="bot-pin">
                        <Flag
                          label={t("置顶会话", "Pin chat")}
                          value={!!target().pinned}
                          disabled={blocked()}
                          change={(value) => run(() => api.pin(target().id, value))}
                        />
                      </View>
                      <If when={!target().main}>
                        <Flag
                          label={t("从侧边栏隐藏", "Hide from sidebar")}
                          value={!!target().hidden}
                          disabled={blocked()}
                          change={(hidden) =>
                            run(() => api.call("set-flags", { id: target().id, hidden }))
                          }
                        />
                      </If>
                    </If>
                    <Actions>
                      <If when={!room}>
                        <Button
                          testID="bot-new-session"
                          variant="secondary"
                          disabled={blocked()}
                          label={
                            bot ? t("开始新篇章", "Start fresh part") : t("新建会话", "New session")
                          }
                          onPress={p.start}
                        />
                      </If>
                      <Button
                        variant="ghost"
                        icon="reload"
                        label={t("刷新", "Refresh")}
                        onPress={refresh}
                      />
                    </Actions>
                    <If when={bot || room}>
                      <Management
                        openCopy={p.chat.openCopy}
                        target={target()}
                        api={api}
                        t={t}
                        disabled={blocked()}
                        run={run}
                      />
                    </If>
                  </View>
                </If>
              </View>
            </Scroll>
          )}
        </Each>
      </If>
    </View>
  );
}
