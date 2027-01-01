import { tuiPanels } from "../../inject/panels";
import { registeredProviders } from "../../inject/providers";
import { terminalCommands } from "../../registry/terminal";
import { Button, Tab, Tabs } from "nsh/base";
import {
  cleanup,
  computed,
  effect,
  keymap,
  linkedSignal,
  signal,
  Scroll,
  Text,
  View,
  type ScrollRef,
} from "nsh";
import { writeClipboard } from "../prompt/clipboard";
import { TuiInput } from "./tui-input";
import { choiceWheel } from "./choice-wheel";
import type { DshStore } from "../../shared/app-store";
import type { BackgroundJob, SubagentNode } from "../../shared/domain-types";
import { SHORTCUT_SPECS, shortcutKeys } from "../../shared/keymap-config";
import { choiceText, selectablePreset } from "../../shared/choice-labels";
import { searchSlashCommands } from "../../shared/slash-commands";
import { CELL_HEIGHT, CELL_WIDTH, tuiTips } from "../config";
import type { TuiPanelId, TuiScene } from "../types/navigation";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { workspaceTitle } from "../utils/labels";
import { getActiveTuiPlugins } from "../../inject/tui";
import { terminalOverlays } from "../../inject/dynamic";
import { windowOf } from "../pages/session-model";

import type { TuiOverlayChoice } from "../../inject/tui-types";

type Choice = TuiOverlayChoice & { detail?: string; keywords?: string[]; active?: boolean };

type SceneProps = { store: DshStore; rows: () => number; onClose: () => void };
const plain = "font-mono text-xs text-foreground";
const dim = "font-mono text-xs text-muted-foreground";
const inset = { paddingHorizontal: 2 * CELL_WIDTH, paddingVertical: CELL_HEIGHT };
const navigation = { when: "always", overFocused: true, forFocus: true } as const;

// SubagentDashboard and JobsPanel share the full-screen divider, count line,
// exit button and empty state. NSH measures the scroll offset in pixels.
function roster(props: SceneProps) {
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const close = () => props.onClose();
  const counts = (entries: readonly { status: string }[], jobs = false) => {
    const running = entries.filter(row => row.status === "running" || (jobs && row.status === "stopping")).length;
    const completed = entries.filter(row => row.status === "completed").length;
    const failed = entries.filter(row => row.status === "failed" || (jobs && row.status === "killed")).length;
    return `${running} ${t("running", "运行中")}   ${completed} ${t("completed", "已完成")}` +
      (failed ? `   ${failed} ${t("failed", "失败")}` : "");
  };
  let ref: ScrollRef | undefined;
  let offset = 0;
  const scroll = (lines: number) => {
    offset = Math.max(0, offset + lines * CELL_HEIGHT);
    ref?.scrollTo({ y: offset, animated: false });
  };
  const attach = (node: ScrollRef) => { ref = node; };
  const track = (e: { offset: { y: number } }) => { offset = e.offset.y; };
  const empty = () => Math.max(2, Math.floor((props.rows() - 16) / 3)) * CELL_HEIGHT;
  return { t, counts, scroll, attach, track, empty, close };
}

function RosterHeader(props: { title: string; summary: string; onClose: () => void }) {
  return <View>
    <View class="flex-row items-center"><Text class={`${plain} font-bold`}>{`── ${props.title} `}</Text><View class="flex-1 border-b border-foreground" /></View>
    <View class="flex-row items-center" style={{ marginVertical: CELL_HEIGHT }}>
      <Text class={`${dim} flex-1 truncate`}>{props.summary}</Text>
      <Button focusable={false} onPress={props.onClose}><Text class={dim}> ✕</Text></Button>
    </View>
  </View>;
}

export function copyText(store: DshStore, text: string) {
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const failed = () =>
    store.showNotice("/copy", t("Could not copy text.", "复制失败。"), "warning");
  void writeClipboard(store, text).then((result) => {
    if (result === "failed") failed();
    else store.showNotice("/copy", result === "written" ? t(`Copied ${text.length} characters`, `已复制 ${text.length} 个字符`) : t("Copy requested.", "已请求复制。"));
  }, failed);
}

export type Recap = { summary: string; suggestedTitle?: string };

// src/components/RecapPanel.tsx: sessions/recap returns the settled result;
// title changes go through /rename only after an explicit click or 'a'.
export function RecapPanel(props: SceneProps & { recap: () => Recap | null }) {
  const { t, attach, track, scroll, close } = roster(props);
  const applied = linkedSignal((): boolean => { props.recap(); return false; });
  // A recap must never rename a different session after navigation.
  const sessionId = props.store.activeSessionId();
  const title = () => props.recap()?.suggestedTitle?.trim();
  const copy = () => { const text = props.recap()?.summary; if (text) copyText(props.store, text); };
  const apply = () => {
    const value = title();
    if (!value || applied() || !sessionId || sessionId !== props.store.activeSessionId()) return;
    if (props.store.executeSlashCommand(`/rename ${value}`)) {
      applied.set(true);
      props.store.showNotice("/recap", t(`Session title set to "${value}"`, `已将会话标题设为「${value}」`), "success");
    }
  };
  keymap.bind({ escape: close, enter: close, space: close, c: copy, a: apply }, navigation);
  keymap.bind({ up: () => scroll(-3), down: () => scroll(3) }, { ...navigation, repeat: true });
  return <View testID="tui-recap" class="border border-foreground bg-background px-2">
    <Text class={`${plain} font-bold truncate`}>{t("Session recap · A quick recap of recent activity", "会话回顾 · 最近活动的快速复盘")}</Text>
    <Scroll ref={attach} onScroll={track} style={{ maxHeight: Math.max(5, props.rows() - 11) * CELL_HEIGHT }}>
      <Text class={plain}>{props.recap()?.summary}</Text>
    </Scroll>
    <If when={title()}>
      <Button focusable={false} onPress={apply}><Text class={plain}>{`${t("Suggested title", "建议标题")}: ${title()}  ${applied() ? t("✓ Applied", "✓ 已应用") : t("[Apply]", "[应用]")}`}</Text></Button>
    </If>
    <Button focusable={false} onPress={copy}><Text class={`${dim} truncate`}>{t("↑/↓ scroll · Space/Enter/Esc dismiss · c copy", "↑/↓ 滚动 · Space/Enter/Esc 关闭 · c 复制") + (title() && !applied() ? t(" · a Apply", " · a 应用") : "")}</Text></Button>
  </View>;
}

// src/channel/job-format.ts: the bridge supplies durationMs rather than finishedAt.
function jobDuration(job: BackgroundJob, now: number) {
  const ms = job.status === "running" || job.status === "stopping" ? now - job.startedAt : job.durationMs;
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

function timeOf(ms: number) {
  const date = new Date(ms);
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, "0")).join(":");
}

// src/components/JobsPanel.tsx, default variant. Only mirrored outputTail is
// available here; do not infer output channels, progress, or timeline events.
export function JobsScene(props: SceneProps) {
  const { t, counts, scroll, attach, track, empty, close } = roster(props);
  const jobs = () => props.store.transcript().jobs;
  const index = signal(0);
  const focus = () => Math.min(index(), Math.max(0, jobs().length - 1));
  const armed = signal<string | null>(null);
  const expanded = signal(new Set<string>());
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(tick));
  effect(() => {
    if (!armed()) return;
    const timer = setTimeout(() => armed.set(null), 4000);
    return () => clearTimeout(timer);
  });
  const select = (i: number) => { armed.set(null); index.set(Math.max(0, Math.min(i, jobs().length - 1))); };
  const move = (by: number) => { select(focus() + by); scroll(by); };
  const toggle = (i: number) => {
    select(i);
    const id = jobs()[i]?.id;
    if (!id) return;
    const next = new Set(expanded());
    if (next.has(id)) next.delete(id); else next.add(id);
    expanded.set(next);
  };
  const kill = () => {
    const job = jobs()[focus()];
    if (!job || job.sessionId !== props.store.activeSessionId() || (job.status !== "running" && job.status !== "stopping")) return;
    if (armed() !== job.id) { armed.set(job.id); return; }
    armed.set(null);
    if (props.store.call("jobs/kill", { sessionId: job.sessionId, jobId: job.id }) !== null) props.store.refreshActiveTranscript();
  };
  const status = (s: string) => ({ running: t("running", "运行中"), stopping: t("stopping", "停止中"),
    completed: t("completed", "已完成"), failed: t("failed", "失败"), killed: t("killed", "已停止") } as Record<string, string>)[s] ?? s;
  keymap.bind({ escape: close, "ctrl+c": close, e: () => toggle(focus()), k: kill, enter: () => {} }, navigation);
  keymap.bind({ up: () => move(-1), down: () => move(1) }, { ...navigation, repeat: true });
  return (
    <View testID="tui-jobs" class="flex-1 bg-background" style={inset}>
      <RosterHeader
        title={t("Background Jobs", "后台任务")}
        summary={counts(jobs(), true)}
        onClose={props.onClose}
      />
      <Scroll ref={attach} onScroll={track} class="flex-1">
        <If when={!jobs().length}>
          <View class="items-center" style={{ marginTop: empty() }}>
            <Text class={dim}>○</Text>
            <Text class={dim}>
              {props.store.transcript().jobsError ||
                t("No background jobs in the current session", "当前会话暂无后台任务")}
            </Text>
            <Text class={dim} style={{ marginTop: CELL_HEIGHT }}>
              {t(
                "Commands the agent runs in the background appear here",
                "后台运行的命令（run_in_background）会出现在这里",
              )}
            </Text>
          </View>
        </If>
        <Each of={jobs()} key={(job) => job.id}>
          {(job, i) => (
            <View>
              <Button
                focusable={false}
                selected={i() === focus()}
                class="flex-row"
                onPress={() => select(i())}
              >
                <Text
                  style={{ width: CELL_WIDTH * 13 }}
                >{`${i() === focus() ? "❯" : " "}● ${truncateCells(job().id, 9)}`}</Text>
                <Text
                  class={`${plain} flex-1`}
                  style={{ numberOfLines: expanded().has(job().id) ? undefined : 1 }}
                >
                  {job().description ?? job().command}
                </Text>
                <Text class={armed() === job().id ? `${plain} font-bold` : dim}>
                  {armed() === job().id
                    ? t("press k again to confirm", "再按 k 确认停止")
                    : ` ${jobDuration(job(), now())}  ${status(job().status)}`}
                </Text>
              </Button>
              <If when={i() === focus()}>
                <View style={{ paddingLeft: CELL_WIDTH * 4 }}>
                  <Button
                    focusable={false}
                    expanded={expanded().has(job().id)}
                    onPress={() => toggle(i())}
                  >
                    <Text
                      class={plain}
                      style={{ numberOfLines: expanded().has(job().id) ? undefined : 1 }}
                    >
                      {job().command}
                    </Text>
                  </Button>
                  <Text
                    class={dim}
                  >{`${t("started", "开始")} ${timeOf(job().startedAt)}${job().exitCode === null ? "" : ` · ${t("finished", "结束")} ${timeOf(job().startedAt + job().durationMs)} · exit ${job().exitCode}`}`}</Text>
                  <Text class={dim}>
                    {job().outputTail ||
                      job().detail ||
                      job().progress ||
                      t(
                        "(no mirrored output yet — appears when the agent reads it)",
                        "（暂无镜像输出——agent 读取后显示）",
                      )}
                  </Text>
                </View>
              </If>
            </View>
          )}
        </Each>
      </Scroll>
      <Text class={`${dim} border-t border-muted truncate`}>
        {t(
          "↑/↓ select · e expand/fold · press k twice to stop · Esc close",
          "↑/↓ 选择 · e 展开/收起 · k 两次停止 · Esc 关闭",
        )}
      </Text>
    </View>
  );
}

// src/components/SubagentDashboard.tsx: focus follows a stable roster key.
// The current Rust projection exposes the detail summary, not the child log.
export function SubagentDashboard(props: SceneProps & { columns: () => number }) {
  const { t, counts, scroll, attach, track, empty } = roster(props);
  const agents = () => props.store.transcript().subagents;
  const team = () => props.store.transcript().team;
  const entries = computed(() => {
    const ordered = [...agents().filter(a => !a.parentId), ...agents().filter(a => a.parentId)];
    const members = team().enabled ? team().members : [];
    const used = new Set(members.map(member => member.id));
    return [
      ...members.map(m => ({ key: m.id, title: m.name, status: m.status, agent: ordered.find(a => a.id === m.id) })),
      ...ordered.filter(a => !used.has(a.id)).map(a => ({ key: a.id, title: a.role, status: a.status, agent: a })),
    ];
  });
  const selected = signal({ key: "", index: 0 });
  const focus = computed(() => {
    const i = entries().findIndex(entry => entry.key === selected().key);
    return i >= 0 ? i : Math.min(selected().index, Math.max(0, entries().length - 1));
  });
  const detailId = signal<string | null>(null);
  const detail = () => agents().find(a => a.id === detailId());
  const move = (by: number) => {
    if (!detail()) {
      const index = Math.max(0, Math.min(entries().length - 1, focus() + by));
      selected.set({ index, key: entries()[index]?.key ?? "" });
    }
    scroll(by * 3);
  };
  const back = () => { if (detail()) { detailId.set(null); scroll(-Infinity); } else props.onClose(); };
  const open = (i: number) => {
    const row = entries()[i];
    if (!row?.agent) return;
    selected.set({ index: i, key: row.key });
    detailId.set(row.agent.id);
    scroll(-Infinity);
  };
  const lastMessage = (agent: SubagentNode | undefined) => {
    if (!agent) return "";
    const msg = [...team().messages].reverse().find(m => m.from === agent.id || m.to === agent.id);
    return msg ? `${msg.from} → ${msg.to}: ${msg.content}` : "";
  };
  keymap.bind({ escape: back, "ctrl+c": back, enter: () => detail() ? back() : open(focus()) }, navigation);
  keymap.bind({ up: () => move(-1), down: () => move(1) }, { ...navigation, repeat: true });
  return (
    <View testID="tui-subagent-dashboard" class="flex-1 bg-background" style={inset}>
      <RosterHeader
        title={
          detail()?.role ??
          (team().enabled ? t("Agent Team", "代理团队") : t("Subagent Dashboard", "子代理面板"))
        }
        summary={detail() ? `${detail()?.id} · ${detail()?.status}` : counts(agents())}
        onClose={back}
      />
      <Scroll ref={attach} onScroll={track} class="flex-1">
        <If when={detail()}>
          {(agent) => (
            <View testID="tui-subagent-detail">
              <Text class={plain}>{`${agent().model} · ${agent().tokens} tok`}</Text>
              <Text class={dim}>{t("Summary", "摘要")}</Text>
              <Text class={plain}>{agent().summary || t("No summary yet", "暂无摘要")}</Text>
            </View>
          )}
        </If>
        <If when={!detail()}>
          <If when={team().enabled}>
            <Text class={dim}>
              {t("Members\n  ◆ lead · this session", "成员\n  ◆ lead · 当前会话")}
            </Text>
          </If>
          <If when={!entries().length && !team().enabled}>
            <View class="items-center" style={{ marginTop: empty() }}>
              <Text class={dim}>○</Text>
              <Text class={dim}>
                {t("No subagents in the current session", "当前会话暂无子代理")}
              </Text>
              <Text class={dim} style={{ marginTop: CELL_HEIGHT }}>
                {t(
                  "Subagents appear here once the main agent starts Task delegations",
                  "让主代理发起 Task 后，子代理会出现在这里",
                )}
              </Text>
            </View>
          </If>
          <Each of={entries()} key={(row) => row.key}>
            {(row, i) => (
              <Button focusable={false} selected={focus() === i()} onPress={() => open(i())}>
                <Text
                  style={{ numberOfLines: 1 }}
                >{`${focus() === i() ? "❯" : " "} ${row().agent?.parentId ? "↳ " : ""}${row().title} · ${row().status}`}</Text>
                <If when={row().agent}>
                  <Text
                    class={`${dim} truncate`}
                  >{`  ${row().agent?.model} · ${row().agent?.tokens} tok · ${row().agent?.summary}`}</Text>
                </If>
                <If when={lastMessage(row().agent)}>
                  <Text class={`${dim} truncate`}>{lastMessage(row().agent)}</Text>
                </If>
                <If when={i() + 1 < entries().length}>
                  <Text class={`${dim} truncate`}>
                    {"─".repeat(Math.max(20, Math.min(72, props.columns() - 6)))}
                  </Text>
                </If>
              </Button>
            )}
          </Each>
          <If when={team().enabled}>
            <Text
              class={dim}
            >{`${t("Tasks", "任务板")} · ${team().tasks.filter((task) => task.status === "completed").length}/${team().tasks.length}`}</Text>
            <Each of={team().tasks} key={(task) => task.id}>
              {(task) => (
                <Text
                  class={`${plain} truncate`}
                >{`${task().status === "completed" ? "●" : task().status === "in_progress" ? "◐" : "○"} ${task().title}${props.columns() >= 40 && task().assignee ? ` @${task().assignee}` : ""}${task().conflictWarning ? " ⚠" : ""}`}</Text>
              )}
            </Each>
          </If>
        </If>
      </Scroll>
      <Text class={`${dim} border-t border-muted truncate`}>
        {detail()
          ? t("↑/↓ scroll · Esc back", "↑/↓ 滚动 · Esc 返回")
          : t("↑/↓ select · Enter view detail · Esc close", "↑/↓ 选择 · Enter 查看详情 · Esc 关闭")}
      </Text>
    </View>
  );
}

interface OverlayProps {
  store: DshStore; rows: () => number; onScene: (scene: TuiScene) => void;
  onSelectPanel: (panel: TuiPanelId) => void; activePanel?: () => TuiPanelId; onClose: () => void;
}

export function TuiOverlayHost(props: OverlayProps) {
  const extension = () => {
    const kind = props.store.overlay();
    const key = terminalCommands.some((command) => command.name === kind) ? "plugin:" + kind : kind;
    return key
      ? terminalOverlays.entries(props.store).find((entry) => entry.name === key)?.render
      : undefined;
  };
  return <If when={extension()} else={<ChoiceOverlay {...props} />}>{render => render()(props)}</If>;
}

function ChoiceOverlay(props: OverlayProps) {
  const kind = () => props.store.overlay();
  const lang = () => props.store.settings().lang;
  const t = (en: string, zh: string) => localized(lang(), en, zh);
  const filter = linkedSignal((): string => { kind(); return ""; });
  const confirm = linkedSignal((): Choice | null => { kind(); return null; });
  const commands = linkedSignal((): boolean => { kind(); return false; });
  const size = () => Math.max(2, Math.min(15, props.rows() - 8));
  const pluginScope = computed(() => {
    if (!kind()?.startsWith("plugin:")) return;
    const store = props.store;
    const session = store.activeSessionId();
    const { connected, dshPid } = store.runtime();
    if (!connected || store.transcript().backend !== "dsh") return;
    const overlay = getActiveTuiPlugins(store).find(plugin => plugin.overlay?.id === kind())?.overlay;
    if (!session && !overlay?.drafts) return;
    return overlay && { session, device: store.deviceScope(), dshPid, overlay };
  }, { equals: (a, b) => a?.session === b?.session && a?.device === b?.device && a?.dshPid === b?.dshPid && a?.overlay === b?.overlay });
  const prompt = linkedSignal((): Choice | null => { pluginScope(); return null; });
  const secret = linkedSignal((): string => { prompt(); return ""; });
  effect(() => {
    const input = prompt()?.secret;
    if (input && !input.valid()) prompt.set(null);
  });
  let owner = pluginScope();
  effect(() => {
    if (!kind()?.startsWith("plugin:")) { owner = undefined; return; }
    const scope = pluginScope();
    if (!scope || (owner && owner !== scope)) props.onClose();
    else owner = scope;
  });
  cleanup(() => { owner = undefined; });
  const choices = computed((): Choice[] => {
    const settings = props.store.settings();
    const sessionId = props.store.activeSessionId();
    const current = props.store.transcript();
    const command = (line: string) => () => { if (props.store.executeSlashCommand(line)) props.onClose(); };
    if(kind()?.startsWith("plugin:")){
        const scope = pluginScope();
        if (!scope || scope !== owner) return [];
        return scope.overlay.choices(props.store, () => {
          if (scope === owner && scope === pluginScope()) props.onClose();
        });
    }
    switch(kind()){
      case "model": {
        const providers = new Map<string, string>();
        for (const { id, source } of registeredProviders.entries(props.store)) {
          if (!source.userDefined()) providers.set(id, source.name);
        }
        return props.store.models().map((m) => ({
          label: m.label || m.id,
          detail: `${providers.get(m.provider) || m.provider} · ${m.id}${m.contextWindow ? ` · ${Math.round(m.contextWindow / 1000)}k` : ""}`,
          active: m === props.store.currentModel(),
          run: command(`/model ${props.store.modelKey(m)}`),
        }));
      }
      case "effort": {
        const model = props.store.currentModel();
        return (model?.efforts ?? []).map(level => ({ label: props.store.choiceName("effort", level), keywords: [level], active: level === (sessionId ? current.effort : settings.defaultEffort), run: command(`/effort ${level}`) }));
      }
      case "permission": case "preset": {
        const permission = kind() === "permission";
        const id = permission ? sessionId ? current.permission : settings.defaultPermission : sessionId ? current.preset : settings.defaultPreset;
        return (permission ? props.store.permissions() : props.store.presets().filter(selectablePreset)).map(p => ({
          ...choiceText(permission ? "permission" : "preset", p, lang()), active: p.id === id, run: command(`/${kind()} ${p.id}`),
        }));
      }
      case "lang":
        return ["en", "zh-CN"].map((value) => ({
          label: value === "en" ? "English" : "简体中文",
          active: value === lang(),
          run: command(`/lang ${value}`),
        }));
      case "plan":
        return sessionId
          ? ["on", "off"].map((value) => ({ label: value, run: command(`/plan ${value}`) }))
          : [{ label: t("Start a conversation to change plan mode", "开始会话后可切换规划模式") }];
      case "panel":
        return tuiPanels(props.store).map((tab) => ({
          label: `${tab.num}  ${tab.label}`,
          active: tab.id === props.activePanel?.(),
          run: () => {
            props.onClose();
            props.onSelectPanel(tab.id);
          },
        }));
      case "skills":
        return props.store.skills().map((s) => ({
          label: `/${s.name}`,
          detail: s.description,
          run: () => {
            props.store.draft.set(`/${s.name} `);
            props.onClose();
          },
        }));
      case "workspace":
        return [
          {
            label: t("Manage workspaces", "管理工作区"),
            run: () => {
              props.onClose();
              props.onScene("supervisor");
            },
          },
          ...props.store.workspaces().map((ws) => ({
            label: workspaceTitle(ws.name, lang()),
            detail: ws.path,
            active: current.cwd === ws.path,
            run: () => {
              props.store.newDraft(ws.path, ws.id);
              props.onClose();
              props.onScene("chat");
            },
          })),
        ];
      case "doctor":
        return (props.store.doctorReport()?.checks ?? []).map((check) => ({
          label: `${check.ok ? "✓" : "×"} ${check.label}`,
          detail: `${check.detail} ${check.remediation ?? ""}`,
        }));
      case "migrate":
        return props.store.migrations().map((entry) => ({
          label: entry.source,
          detail: `${entry.sessionsFound} · ${entry.sourceDir}`,
          confirm: true,
          run: () => {
            if (props.store.call("migrate/run", { source: entry.source, dryRun: false })) {
              props.store.refreshBootstrap();
              props.onClose();
            }
          },
        }));
      case "tips":
        return tuiTips(lang()).map((label) => ({ label }));
      case "help":
        return commands()
          ? searchSlashCommands(filter(), lang(), props.store.slashContributions()).map((cmd) => ({
              label:
                (cmd.source === "skill" ? cmd.name : `/${cmd.name}`) +
                (cmd.source !== "skill" && cmd.usage ? ` ${cmd.usage}` : ""),
              detail: cmd.groupLabel ? `[${cmd.groupLabel}] ${cmd.description}` : cmd.description,
              run: () => {
                props.store.draft.set(`/${cmd.name} `);
                props.onClose();
              },
            }))
          : SHORTCUT_SPECS.filter((spec) => spec.scope !== "app").map((spec) => ({
              label: [
                ...new Set(
                  shortcutKeys(spec, settings.shortcuts).map((k) => (k === "ctrl+q" ? "alt+q" : k)),
                ),
              ].join(" / "),
              detail: t(spec.labelEn, spec.labelZh),
            }));
      case "mcp":
      case "plugin":
      case "provider": {
        const target = kind() === "mcp" ? "mcp" : kind() === "plugin" ? "plugins" : "providers";
        return [{ label: t("Open manager", "打开管理页"), detail: target, run: () => { props.onClose(); props.onScene(target); } }];
      }
      default: return [];
    }
  });
  const emptyCatalog = () => kind() === "model" && !props.store.models().length;
  const busy = () => props.store.starting() || props.store.catalogPending();
  function retryCatalog() {
    if (busy()) return;
    if (props.store.runtime().connected) props.store.readCatalog(true);
    else props.store.ensureRuntime();
  }
  const matches = computed(() => {
    if (commands() && kind() === "help") return choices();
    const term = filter().trim().toLowerCase();
    return choices().filter(c => [c.label, c.detail, ...(c.keywords ?? [])].join(" ").toLowerCase().includes(term));
  });
  // Refreshes with the same active index must not reset keyboard navigation.
  const activeIndex = computed(() => filter() ? 0 : Math.max(0, matches().findIndex(c => c.active)));
  const cursor = linkedSignal(() => { kind(); return activeIndex(); });
  const current = () => Math.min(cursor(), matches().length - 1);
  const scrollMenu = choiceWheel(current, () => matches().length, cursor.set);
  // screens/chatOverlay.ts: move wraps around the picker, never behind confirm.
  const move = (by: number) => {
    const count = matches().length;
    if (!count || confirm() || prompt()) return;
    cursor.set(Math.abs(by) === 1 && kind() !== "help" && kind() !== "model"
      ? (current() + by + count) % count : Math.max(0, Math.min(current() + by, count - 1)));
  };
  const escape = () => {
    if (prompt()) prompt.set(null);
    else if (confirm()) confirm.set(null);
    else if (filter()) { filter.set(""); cursor.set(0); }
    else props.onClose();
  };
  const select = (row?: Choice) => {
    const input = prompt()?.secret;
    if (input) {
      const value = secret().trim();
      if (!value) return;
      prompt.set(null);
      if (owner && owner === pluginScope() && input.valid()) input.submit(value);
      return;
    }
    const action = confirm() ?? row;
    if (!action && emptyCatalog()) return retryCatalog();
    if (!action) return;
    if (action.confirm && !confirm()) { confirm.set(action); return; }
    confirm.set(null);
    if (kind()?.startsWith("plugin:") && (action.run || action.secret)) {
      if (!owner || owner !== pluginScope()) return;
      filter.set("");
      cursor.set(0);
    }
    if (action.secret) {
      if (action.secret.valid()) prompt.set(action);
      return;
    }
    action.run?.();
  };
  function showCommands(next: boolean) {
    if (kind() !== "help" || commands() === next) return;
    commands.set(next);
    cursor.set(0);
    filter.set("");
  }
  const tab = () => showCommands(!commands());
  keymap.bind({ escape, tab, "shift+tab": tab, enter: () => select(matches()[current()]),
    up: () => move(-1), down: () => move(1), pageup: () => move(-size()), pagedown: () => move(size()),
  }, { when: "always", overFocused: true, forFocus: true });
  return (
    <View
      testID="tui-overlay"
      class="absolute inset-x-0 bottom-0 border border-foreground bg-background px-2"
      onWheel={kind() === "share" || confirm() || prompt() ? undefined : scrollMenu}
      style={{ maxHeight: Math.max(5, props.rows() - 1) * CELL_HEIGHT }}
    >
      <View class="flex-row justify-between">
        <Text class={plain}>{`/${kind()?.replace(/^plugin:/, "")}`}</Text>
        <If when={kind() === "help"}>
          <Tabs orientation="horizontal" class="flex-row gap-2">
            <Tab focusable={false} selected={!commands()} onPress={() => showCommands(false)}>
              <Text>{t("Shortcuts", "快捷键")}</Text>
            </Tab>
            <Tab focusable={false} selected={commands()} onPress={() => showCommands(true)}>
              <Text>{t("Commands", "命令")}</Text>
            </Tab>
          </Tabs>
          <Text class={dim}>Tab</Text>
        </If>
        <If when={kind() === "share"}>
          <Button testID="tui-share-copy" onPress={() => copyText(props.store, props.store.sharePayload())}>
            <Text class="font-mono text-xs text-foreground">{t("Copy", "复制")}</Text>
          </Button>
        </If>
        <Button focusable={false} testID="tui-overlay-close" onPress={escape}><Text class="font-mono text-xs text-muted-foreground">Esc ↩</Text></Button>
      </View>
      <If when={kind() === "share"}><Scroll class="max-h-64"><Text class="font-mono text-xs text-foreground">{props.store.sharePayload()}</Text></Scroll></If>
      <If when={!!prompt()}>
        <Text class="font-mono text-xs text-foreground">{prompt()?.label}</Text>
        <TuiInput testID="tui-overlay-secret" masked autoFocus autoComplete="off" autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={prompt()?.label} class="font-mono text-xs text-foreground" style={{ height: CELL_HEIGHT }}
          value={secret()} onChange={({ value }) => secret.set(value)} />
        <Button focusable={false} testID="tui-overlay-submit" disabled={!secret().trim()} onPress={() => select()}>
          <Text class="font-mono text-xs text-foreground">{t("Enter to submit · Esc to cancel", "回车提交 · Esc 取消")}</Text>
        </Button>
      </If>
      <If when={kind() !== "share" && !confirm() && !prompt()}>
        <If when={kind() !== "panel"}>
          <TuiInput testID="tui-overlay-filter" class="font-mono text-xs text-foreground" style={{ height: CELL_HEIGHT }} autoFocus placeholder={t("Filter…", "筛选…")} value={filter()}
            onChange={({ value }) => { filter.set(value); cursor.set(0); }} />
        </If>
        <If when={!matches().length}>
          <If when={emptyCatalog()} else={<Text class={dim}>{t("No entries", "暂无条目")}</Text>}>
            <If
              when={!busy()}
              else={<Text class={dim}>{t("Loading models…", "正在加载模型…")}</Text>}
            >
              <Text class={dim} style={{ numberOfLines: 2 }}>
                {props.store.runtime().connected
                  ? props.store.catalogErrors()[0] || t("No models", "暂无模型")
                  : t("Offline", "未连接")}
              </Text>
              <Button focusable={false} selected onPress={retryCatalog}>
                <Text>{t("Enter to retry", "回车重试")}</Text>
              </Button>
            </If>
          </If>
        </If>
        <Each of={windowOf(matches(), current(), size())} key="index">
          {(row) => (
            <Button
              focusable={false}
              selected={matches()[current()] === row()}
              onPress={() => select(row())}
            >
              <Text style={{ numberOfLines: 1 }}>
                {`${matches()[current()] === row() ? "❯ " : "  "}${row().active ? "● " : ""}${row().label}  ${row().detail ?? ""}`}
              </Text>
            </Button>
          )}
        </Each>
      </If>
      <If when={!!confirm()}><Button focusable={false} onPress={() => select()}><Text class="font-mono text-xs text-foreground">{`${confirm()?.label}  ·  ${t("Enter to confirm · Esc to cancel", "回车确认 · Esc 取消")}`}</Text></Button></If>
    </View>
  );
}
