import { batch, computed, effect, keymap, linkedSignal, signal, Text, View } from "nsh";
import { Button, Toggle } from "nsh/base";
import type { DshStore } from "../../../shared/app-store";
import type { SessionSummary } from "../../../shared/domain-types";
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

export function SessionSupervisorScene(props: SessionProps & { onNew: () => void }) {
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const rail = computed(() => workspaceRail(props.store.workspaces(), props.store.sessions()));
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
  const blocked = () => menu() !== null || targetId() !== null;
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
  const visible = computed(() => windowOf(matches(), index(), Math.floor((props.rows() - 8 - (targetId() ? 5 : 0)) / 2)));
  const railIndex = () => rail().findIndex(e => e.id === selected()?.id);
  const actions = () => [t("Show sessions", "查看会话"), t("New session", "新建会话"),
    ...(selected()?.registered ? [t("Remove workspace", "移除工作区")] : [])];
  const sessionActions = () => [t("Open", "打开"), target()?.pinned ? t("Unpin", "取消置顶") : t("Pin", "置顶"),
    t("Rename", "重命名"), t("Fork at tip", "从末尾分叉"), t("Cancel", "取消")];

  function openActions(session?: SessionSummary) {
    if (!session || blocked()) return;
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
    if (!session || i === 4) { rename.set(null); targetId.set(null); return; }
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
    if (!target || target.state !== "running" || target.id === props.store.activeSessionId()) return;
    if (props.store.call("sessions/cancel", { sessionId: target.id })) props.store.refreshBootstrap();
  }
  function move(by: number) {
    if (confirming() || rename() !== null) return;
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
    else if (menu() !== null) menu.set(null);
    else if (props.store.notice()) props.store.notice.set(null);
    else if (query()) query.set("");
    else props.onBack();
  }
  function enter() {
    if (targetId()) sessionAction(actionIndex());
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
      if (session) props.onSelect(session.id);
      else if (cursor() === null || !query()) start();
    }
  }
  keymap.bind({ escape, enter, up: () => move(-1), down: () => move(1),
    pageup: () => move(-1), pagedown: () => move(1),
    "mod+n": () => { if (!blocked()) start(); }, "mod+enter": () => { if (!blocked()) start(); },
    "mod+l": () => { if (!blocked()) props.store.refreshBootstrap(); },
    "mod+x": () => { if (!blocked() && !railFocus()) stop(); },
    "mod+p": () => { const row = focused(); if (!blocked() && !railFocus() && row) pin(row); },
    "shift+f10": () => { if (!railFocus()) openActions(focused()); },
    "mod+r": () => { const row = focused(); if (!blocked() && !railFocus() && row) { openActions(row); rename.set(row.title); } },
  }, { when: "always", overFocused: true });
  effect(() => {
    if (blocked()) return;
    return keymap.bind({ left: () => { if (rail().length) railFocus.set(true); },
      right: () => railFocus.set(false) }, { when: "always", overFocused: true });
  });

  return (
    <View testID="tui-supervisor-scene" class="flex-1 px-2 bg-background">
      <View class="flex-row justify-between">
        <Text class="font-mono text-xs font-bold text-foreground">{t("Sessions  /  DSH", "会话  /  DSH")}</Text>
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
                <Button focusable={false} class="flex-1" onPress={() => { if (!blocked()) props.onSelect(s().id); }}>
                  <Text class={!railFocus() && s().id === focused()?.id ? "font-mono text-xs text-background bg-foreground" : "font-mono text-xs text-foreground"} style={{ numberOfLines: 1 }}>
                    {`${!railFocus() && s().id === focused()?.id ? "❯ " : "  "}${s().unread ? "● " : ""}${truncateCells(s().title || s().preview || s().id, listWidth() - 12)}`}
                  </Text>
                </Button>
                <Toggle focusable={false} testID={`tui-pin-${s().id}`} pressed={s().pinned} disabled={blocked()} onChange={() => pin(s())}>
                  <Text class="font-mono text-xs text-foreground">{s().pinned ? " ★ " : " ☆ "}</Text>
                </Toggle>
                <Button focusable={false} testID={`tui-actions-${s().id}`} onPress={() => openActions(s())}><Text class="font-mono text-xs text-muted-foreground"> ⋯ </Text></Button>
              </View>
              <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                {`  ${s().state}  ${s().model ?? ""}  ${s().messageCount} ${t("messages", "条消息")}  ${new Date(s().updatedAt).toISOString().slice(0, 16).replace("T", " ")}`}
              </Text>
            </View>}</Each>
          </View>
        </If>
      </View>
      <If when={!!targetId() && rename() === null}>
        <View testID="tui-session-actions" class="px-2 bg-muted">
          <Each of={sessionActions()} key="index">{(action, i) => <Button focusable={false} onPress={() => sessionAction(i())}>
            <Text class={i() === actionIndex() ? "font-mono text-xs text-background bg-foreground" : "font-mono text-xs text-foreground"}>{`${i() === actionIndex() ? "❯ " : "  "}${action()}`}</Text>
          </Button>}</Each>
        </View>
      </If>
      <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>{blocked()
        ? t("Enter confirm   Esc cancel", "回车确认   Esc 取消")
        : t("←→ pane  ↑↓ move  Enter open  Ctrl+P pin  Shift+F10 menu  Ctrl+L reload  Ctrl+X stop", "←→ 切栏  ↑↓ 选择  回车打开  Ctrl+P 置顶  Shift+F10 菜单  Ctrl+L 刷新  Ctrl+X 停止")}</Text>
    </View>
  );
}

export { SessionTreeScene } from "./session-tree";
