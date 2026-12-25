import { batch, computed, effect, keymap, linkedSignal, signal, Text, View } from "nsh";
import { ForeignSessions } from "./foreign-sessions";
import { deleteRequest } from "./session-foreign";
import { Button, Toggle } from "nsh/base";
import type { DshStore } from "../../../shared/app-store";
import type { SessionSummary } from "../../../shared/domain-types";
import { archiveAcknowledged, archiveRequest, canArchive, type ArchiveReview } from "./session-archive";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { TuiInput } from "../ui/tui-input";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { normalizePath, windowOf, workspaceRail, type RailEntry } from "./session-model";

export interface SessionProps {
  store: DshStore;
  columns: () => number;
  rows: () => number;
  onBack: () => void;
  onSelect: (id: string) => void;
}

type SupervisorProps = SessionProps & { onNew: () => void };
export function SessionSupervisorScene(props: SupervisorProps) {
  const source = signal("dsh");
  let tabs: string[] | undefined;
  function cycle(by: number) {
    if (!tabs) {
      const sources = props.store.call<string[]>("foreign/sources", {});
      if (!sources) return;
      tabs = ["dsh", ...sources];
    }
    source.set(tabs[(tabs.indexOf(source()) + by + tabs.length) % tabs.length] ?? "dsh");
  }
  return <If when={source() === "dsh"} else={<ForeignSessions {...props} source={source} cycle={cycle} />}>
    <LocalSessions {...props} cycle={cycle} />
  </If>;
}

function LocalSessions(props: SupervisorProps & { cycle: (by: number) => void }) {
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const showArchived = signal(false);
  const review = signal<ArchiveReview | null>(null);
  const ready = () => props.store.runtime().connected && !props.store.starting();
  const eligible = (row: SessionSummary) => canArchive(row, props.store.activeSessionId(), ready());
  const rail = computed(() => workspaceRail(props.store.workspaces(), props.store.sessions(), showArchived()));
  const selectedId = signal<string | null>(null);
  const selected = computed(() => rail().find(e => e.id === selectedId()) ??
    rail().find(e => normalizePath(e.path) === normalizePath(props.store.transcript().cwd)) ?? rail()[0]);
  const railFocus = signal(false);
  const query = signal("");
  const menu = signal<number | null>(null);
  const confirming = signal<string | null>(null);
  const targetId = signal<string | null>(null);
  const target = () => props.store.sessions().find(s => s.id === targetId());
  const actionIndex = signal(0);
  const rename = signal<string | null>(null);
  const deleting = signal<SessionSummary | null>(null);
  const blocked = () => !!deleting() || !!review() || menu() !== null || targetId() !== null;
  const wide = () => props.columns() >= 84;
  const railWidth = () => wide() ? Math.min(38, Math.max(24, Math.floor(props.columns() * .3))) : props.columns();
  const listWidth = () => props.columns() - (wide() ? railWidth() + 1 : 0);
  const matches = computed(() => {
    const needle = query().trim().toLowerCase();
    const entry = selected();
    return entry?.sessions.filter(s => [s.title, s.cwd, s.model, s.id, entry.branch].join("\n").toLowerCase().includes(needle)) ?? [];
  });
  // null selects the new-session card. A missing ID falls back to the first
  // real result, never to the card, so a filter cannot turn Enter into New.
  const cursor = linkedSignal<string | null>(() => props.store.activeSessionId() ?? "");
  const focused = computed(() => cursor() === null ? undefined : matches().find(s => s.id === cursor()) ?? matches()[0]);
  const index = () => matches().findIndex(s => s.id === focused()?.id);
  const visible = computed(() => windowOf(matches(), index(), Math.floor((props.rows() - 8 - (review() || deleting() ? 3 : targetId() ? 6 : 0)) / 2)));
  const railIndex = () => rail().findIndex(e => e.id === selected()?.id);
  const actions = () => [t("Show sessions", "查看会话"), t("New session", "新建会话"),
    ...(selected()?.registered ? [t("Remove workspace", "移除工作区")] : [])];
  const sessionActions = () => [t("Open", "打开"), target()?.pinned ? t("Unpin", "取消置顶") : t("Pin", "置顶"),
    t("Rename", "重命名"), t("Fork at tip", "从末尾分叉"), target()?.backend === "dsh" ? t("Archive…", "归档…") : t("Delete…", "删除…"), t("Cancel", "取消")];

  function unavailable() {
    props.store.showNotice("DSH", t("Refresh and choose a non-current, inactive, unoccupied DSH session.",
      "请刷新并选择非当前、未运行且未被占用的 DSH 会话。"), "warning");
  }
  function beginArchive(row: SessionSummary) {
    if (!eligible(row)) return unavailable();
    const grant = props.store.call<{ owner: string }>("sessions/searchArchive", { sessionId: row.id });
    if (!grant) return;
    const pending = { row: { ...row }, owner: grant.owner };
    if (!archiveRequest(pending, row, props.store.activeSessionId(), ready())) return unavailable();
    batch(() => {
      targetId.set(null); railFocus.set(false); cursor.set(row.id); review.set(pending);
    });
  }
  function confirmArchive() {
    const pending = review();
    if (!pending) return;
    review.set(null);
    const store = props.store;
    const current = store.sessions().find(s => s.id === pending.row.id);
    if (!archiveRequest(pending, current, store.activeSessionId(), ready())) return unavailable();
    const rows = store.reloadSessions();
    if (!rows) return;
    const request = archiveRequest(pending, rows.find(s => s.id === pending.row.id), store.activeSessionId(), ready());
    if (!request) return unavailable();
    const reply = store.call<{ sessionId: string; flag: string; value: boolean }>("sessions/archive", request);
    if (!reply) return;
    if (!archiveAcknowledged(pending, reply)) return unavailable();
    store.sessions.update(list => list.map(s => s.id === request.sessionId ? { ...s, archived: request.value } : s));
    store.showNotice("DSH", request.value ? t("Archived", "已归档") : t("Restored", "已恢复"), "success");
  }

  function deletion(row: SessionSummary, current?: SessionSummary) {
    const store = props.store;
    if (!current || store.starting() || store.sending()) return null;
    const grant = store.call<{ owner: string; canDelete: boolean }>("sessions/searchArchive", { sessionId: row.id });
    return deleteRequest(row, current, store.activeSessionId(), grant);
  }
  function deleteUnavailable() {
    props.store.showNotice("DSH", t("Refresh and select an inactive, non-current local session.", "请刷新并选择非当前、未运行的本地会话。"), "warning");
  }
  function manageRow(row: SessionSummary) {
    if (row.backend === "dsh") return beginArchive(row);
    if (!deletion(row, row)) return deleteUnavailable();
    batch(() => { targetId.set(null); cursor.set(row.id); deleting.set({ ...row }); });
  }
  function confirmDelete() {
    const row = deleting();
    deleting.set(null);
    if (!row) return;
    const store = props.store;
    const request = deletion(row, store.reloadSessions()?.find(s => s.id === row.id));
    if (!request) return deleteUnavailable();
    if (store.call<{ deleted: number }>("sessions/delete", request)?.deleted === 1) {
      store.sessions.update(list => list.filter(s => s.id !== row.id));
      store.showNotice("DSH", t("Session deleted", "会话已删除"), "success");
    }
  }
  function openActions(session?: SessionSummary) {
    if (!session || blocked()) return;
    if (session.archived) return beginArchive(session);
    batch(() => { railFocus.set(false); cursor.set(session.id); targetId.set(session.id); actionIndex.set(0); });
  }
  function pin(session: SessionSummary) {
    const result = props.store.call<{ sessionId: string; flag: string; value: boolean }>("sessions/pin", {
      sessionId: session.id, value: !session.pinned,
    });
    if (result?.sessionId !== session.id || result.flag !== "pin") return;
    cursor.set(session.id);
    props.store.sessions.update(list => list.map(s => s.id === result.sessionId ? { ...s, pinned: result.value } : s));
    targetId.set(null);
  }
  function sessionAction(i: number) {
    const session = target();
    if (!session || session.archived || i === sessionActions().length - 1) { rename.set(null); targetId.set(null); return; }
    if (rename() !== null) {
      const title = rename()?.trim();
      if (!title) return;
      const result = props.store.call<{ sessionId: string; title: string }>("sessions/rename", { sessionId: session.id, title });
      if (result?.sessionId !== session.id) return;
      props.store.sessions.update(list => list.map(s => s.id === result.sessionId ? { ...s, title: result.title } : s));
      rename.set(null); targetId.set(null);
    } else if (i === 0) props.onSelect(session.id);
    else if (i === 1) pin(session);
    else if (i === 2) rename.set(session.title);
    else if (i === 4) manageRow(session);
    else if (i === 3 && !props.store.sending()) {
      const child = props.store.branchSession(session.id);
      if (child) props.onSelect(child.id);
    }
  }

  function choose(entry: RailEntry) {
    selectedId.set(entry.id);
    cursor.set("");
    menu.set(null);
  }
  function start() {
    const ws = selected();
    props.store.newDraft(ws?.path || undefined, ws?.registered ? ws.id : undefined);
    props.onNew();
  }
  function stop() {
    const target = focused();
    if (!target || target.archived || target.state !== "running" || target.id === props.store.activeSessionId()) return;
    if (props.store.call("sessions/cancel", { sessionId: target.id })) props.store.refreshBootstrap();
  }
  function move(by: number) {
    if (deleting() || review() || confirming() || rename() !== null) return;
    if (targetId()) {
      const n = sessionActions().length;
      actionIndex.update(i => (i + by + n) % n);
      return;
    }
    if (menu() !== null) {
      const count = actions().length;
      menu.set(((menu() ?? 0) + by + count) % count);
    } else if (railFocus()) {
      const entry = rail()[railIndex() + by];
      if (entry) choose(entry);
    } else {
      cursor.set(matches()[Math.max(-1, Math.min(matches().length - 1, index() + by))]?.id ?? null);
    }
  }
  function escape() {
    if (rename() !== null) rename.set(null);
    else if (targetId()) targetId.set(null);
    else if (confirming()) confirming.set(null);
    else if (deleting()) deleting.set(null);
    else if (review()) review.set(null);
    else if (menu() !== null) menu.set(null);
    else if (props.store.notice()) props.store.notice.set(null);
    else if (query()) query.set("");
    else props.onBack();
  }
  function enter() {
    if (deleting()) confirmDelete();
    else if (review()) confirmArchive();
    else if (targetId()) sessionAction(actionIndex());
    else if (confirming()) {
      if (selected()?.registered && selected()?.id === confirming() && props.store.call("workspaces/delete", { id: confirming() })) props.store.refreshBootstrap();
      confirming.set(null);
      menu.set(null);
    } else if (menu() !== null) {
      if (menu() === 2) confirming.set(selected()?.id ?? null);
      else {
        if (menu() === 1) start();
        menu.set(null);
        railFocus.set(false);
      }
    } else if (railFocus() && selected()) menu.set(0);
    else {
      const session = focused();
      if (session?.archived) beginArchive(session);
      else if (session) props.onSelect(session.id);
      else if (cursor() === null || !query()) start();
    }
  }
  keymap.bind({ escape, enter, up: () => move(-1), down: () => move(1),
    pageup: () => move(-1), pagedown: () => move(1),
    "mod+n": () => { if (!blocked()) start(); }, "mod+enter": () => { if (!blocked()) start(); },
    "mod+l": () => { if (!blocked()) props.store.refreshBootstrap(); },
    "mod+x": () => { if (!blocked() && !railFocus()) stop(); },
    tab: () => { if (!blocked()) props.cycle(1); }, "shift+tab": () => { if (!blocked()) props.cycle(-1); },
    "ctrl+d": () => { const row = focused(); if (!blocked() && !railFocus() && row) manageRow(row); },
    "mod+g": () => { if (!blocked()) showArchived.update(value => !value); },
    "mod+p": () => { const row = focused(); if (!blocked() && !railFocus() && row && !row.archived) pin(row); },
    "shift+f10": () => { if (!railFocus()) openActions(focused()); },
    "mod+r": () => { const row = focused(); if (!blocked() && !railFocus() && row && !row.archived) { openActions(row); rename.set(row.title); } },
  }, { when: "always", overFocused: true });
  effect(() => {
    if (blocked()) return;
    return keymap.bind({ left: () => { if (rail().length) railFocus.set(true); },
      right: () => railFocus.set(false) }, { when: "always", overFocused: true });
  });

  return (
    <View testID="tui-supervisor-scene" class="flex-1 px-2 bg-background">
      <View class="flex-row justify-between">
        <Button focusable={false} disabled={blocked()} onPress={() => { if (!blocked()) props.cycle(1); }}>
          <Text class="font-mono text-xs font-bold text-foreground">{t("Sessions / DSH  ⇥ Tab", "会话 / DSH  ⇥ Tab")}</Text>
        </Button>
        <Toggle testID="tui-show-archived" focusable={false} pressed={showArchived()} disabled={blocked()} onChange={() => showArchived.update(value => !value)}>
          <Text class="font-mono text-xs text-foreground">{`${showArchived() ? "✓ " : ""}${t("Show archived", "显示归档")} Ctrl+G`}</Text>
        </Toggle>
        <Button focusable={false} onPress={escape}><Text class="font-mono text-xs text-muted-foreground">Esc ↩</Text></Button>
      </View>
      <If when={rename() !== null} else={<TuiInput testID="tui-supervisor-filter" class="font-mono text-xs text-foreground" style={{ height: CELL_HEIGHT }} autoFocus value={query()}
        placeholder={t("Filter by title, directory, branch or model", "筛选标题、目录、分支或模型")}
        onChange={({ value }) => { if (!blocked()) { query.set(value); cursor.set(""); railFocus.set(false); } }} />}>
        <TuiInput testID="tui-supervisor-rename" class="font-mono text-xs text-foreground" style={{ height: CELL_HEIGHT }} autoFocus selectTextOnFocus
          placeholder={t("Session title", "会话标题")} value={rename() ?? ""} onChange={({ value }) => rename.set(value)} />
      </If>
      <View class="flex-1 flex-row overflow-hidden" onWheel={e => move(Math.sign(e.delta.y))}>
        <If when={wide() || railFocus()}>
          <View class="border-r border-border" style={{ width: railWidth() * CELL_WIDTH }}>
            <Text class="font-mono text-xs font-bold text-foreground">{`${t("Workspaces", "工作区")}  ${rail().length}`}</Text>
            <Each of={windowOf(rail(), railIndex(), props.rows() - (menu() !== null ? 12 : 6))} key={e => e.id}>
              {e => <Button focusable={false} onPress={() => { if (!blocked()) { choose(e()); railFocus.set(false); } }}
                onContextMenu={() => { if (!blocked()) { choose(e()); railFocus.set(true); menu.set(0); } }}>
                <Text class={e().id === selected()?.id ? "font-mono text-xs font-bold text-foreground" : "font-mono text-xs text-muted-foreground"} style={{ numberOfLines: 1 }}>
                  {`${e().id === selected()?.id ? railFocus() ? "❯ " : "• " : "  "}${truncateCells(e().title || t("Unregistered", "未登记"), railWidth() - 9)}  ${e().sessions.length}`}
                </Text>
              </Button>}
            </Each>
            <If when={menu() !== null}>
              <View class="border border-border px-2">
                <Each of={actions()} key={a => a}>{(action, i) => <Button focusable={false} onPress={() => { if (!confirming()) { menu.set(i()); enter(); } }}>
                  <Text class="font-mono text-xs text-foreground">{`${menu() === i() ? "❯ " : "  "}${action()}`}</Text>
                </Button>}</Each>
                <If when={confirming()}><Text class="font-mono text-xs font-bold text-foreground">{t("Enter to remove · Esc to cancel", "回车确认移除 · Esc 取消")}</Text></If>
              </View>
            </If>
          </View>
        </If>
        <If when={wide() || !railFocus()}>
          <View class="flex-1 px-2">
            <Button focusable={false} onPress={() => { if (!blocked()) railFocus.set(true); }}><Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
              {`${wide() ? "" : "‹ "}${selected()?.path || t("Sessions", "会话")}  ${matches().length}`}
            </Text></Button>
            <Button focusable={false} testID="tui-supervisor-new" onPress={() => { if (!blocked()) start(); }}>
              <Text class="font-mono text-xs font-bold text-foreground">{`${!railFocus() && !focused() ? "❯ " : "  "}＋ ${t("New session", "新建会话")}    Ctrl+N`}</Text>
            </Button>
            <Each of={visible()} key={s => s.id}>{s => <View onContextMenu={() => openActions(s())}>
              <View class="flex-row">
                <Button focusable={false} class="flex-1" onPress={() => { if (!blocked()) { if (s().archived) beginArchive(s()); else props.onSelect(s().id); } }}>
                  <Text class={!railFocus() && s().id === focused()?.id ? "font-mono text-xs text-background bg-foreground" : "font-mono text-xs text-foreground"} style={{ numberOfLines: 1 }}>
                    {`${!railFocus() && s().id === focused()?.id ? "❯ " : "  "}${s().archived ? t("[Archived] ", "[归档] ") : s().unread ? "● " : ""}${truncateCells(s().title || s().preview || s().id, listWidth() - 12)}`}
                  </Text>
                </Button>
                <If when={!s().archived} else={<Button focusable={false} disabled={blocked()} onPress={() => { if (!blocked()) beginArchive(s()); }}>
                  <Text class="font-mono text-xs text-foreground">{t("Restore…", "恢复…")}</Text>
                </Button>}>
                <Toggle focusable={false} testID={`tui-pin-${s().id}`} pressed={s().pinned} disabled={blocked()} onChange={() => pin(s())}>
                  <Text class="font-mono text-xs text-foreground">{s().pinned ? " ★ " : " ☆ "}</Text>
                </Toggle>
                <Button focusable={false} testID={`tui-actions-${s().id}`} onPress={() => openActions(s())}><Text class="font-mono text-xs text-muted-foreground"> ⋯ </Text></Button>
                </If>
              </View>
              <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                {`  ${s().state}  ${s().model ?? ""}  ${s().messageCount} ${t("messages", "条消息")}  ${new Date(s().updatedAt).toISOString().slice(0, 16).replace("T", " ")}`}
              </Text>
            </View>}</Each>
          </View>
        </If>
      </View>
      <If when={!!deleting()}>
        <View testID="tui-delete-review" class="px-2 bg-muted">
          <Text class="font-mono text-xs font-bold text-foreground" style={{ numberOfLines: 1 }}>{t("Permanently delete local session? ", "永久删除本地会话？")}{deleting()?.title}</Text>
          <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>{deleting()?.backend}  {deleting()?.id}</Text>
          <View class="flex-row">
            <Button focusable={false} onPress={escape}><Text class="font-mono text-xs text-foreground">{t("Esc Cancel   ", "Esc 取消   ")}</Text></Button>
            <Button testID="tui-delete-confirm" focusable={false} onPress={confirmDelete}><Text class="font-mono text-xs text-foreground">{t("Enter Delete", "回车删除")}</Text></Button>
          </View>
        </View>
      </If>
      <If when={!!review()}>
        <View testID="tui-archive-review" class="px-2 bg-muted">
          <Text class="font-mono text-xs font-bold text-foreground" style={{ numberOfLines: 1 }}>
            {review()?.row.archived ? t("Restore? ", "确认恢复？") : t("Archive? ", "确认归档？")}{review()?.row.title}
          </Text>
          <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>{review()?.row.id}</Text>
          <View class="flex-row">
            <Button focusable={false} onPress={escape}><Text class="font-mono text-xs text-foreground">{t("Esc Cancel   ", "Esc 取消   ")}</Text></Button>
            <Button testID="tui-archive-confirm" focusable={false} onPress={confirmArchive}><Text class="font-mono text-xs text-foreground">{t("Enter Confirm", "回车确认")}</Text></Button>
          </View>
        </View>
      </If>
      <If when={!!targetId() && rename() === null}>
        <View testID="tui-session-actions" class="px-2 bg-muted">
          <Each of={sessionActions()} key="index">{(action, i) => <Button focusable={false} onPress={() => sessionAction(i())}>
            <Text class={i() === actionIndex() ? "font-mono text-xs text-background bg-foreground" : "font-mono text-xs text-foreground"}>{`${i() === actionIndex() ? "❯ " : "  "}${action()}`}</Text>
          </Button>}</Each>
        </View>
      </If>
      <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>{blocked()
        ? t("Enter confirm   Esc cancel", "回车确认   Esc 取消")
        : (!railFocus() && focused()?.backend === "dsh" ? focused()?.archived ? t("Ctrl+D restore  ", "Ctrl+D 恢复  ") : t("Ctrl+D archive  ", "Ctrl+D 归档  ") : !railFocus() && focused() ? t("Ctrl+D delete  ", "Ctrl+D 删除  ") : "")
          + t("←→ pane  ↑↓ move  Enter open  Ctrl+P pin  Shift+F10 menu  Ctrl+L reload  Ctrl+X stop", "←→ 切栏  ↑↓ 选择  回车打开  Ctrl+P 置顶  Shift+F10 菜单  Ctrl+L 刷新  Ctrl+X 停止")}</Text>
    </View>
  );
}

export { SessionTreeScene } from "./session-tree";
