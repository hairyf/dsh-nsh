import { batch, computed, effect, keymap, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { SessionTreeNode } from "../../shared/domain-types";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { TuiInput } from "../ui/tui-input";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import type { SessionProps } from "./sessions";
import { filterEntries, previewColumns, sessionEntries, treeFilters, windowOf, type SessionEntry } from "./session-model";

const plain = "font-mono text-xs text-foreground";
const muted = "font-mono text-xs text-muted-foreground";
const single = { numberOfLines: 1 };
const flat = (text: string) => text.replace(/[\r\n\t]+/g, " ").trim();
type Operation = "open" | "inspect" | "fork" | "adopt" | "cancel";

export function SessionTreeScene(props: SessionProps) {
  const { store } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const query = signal("");
  const filter = signal(0);
  const selected = signal(`session:${store.activeSessionId() ?? ""}`);
  const menu = signal<SessionEntry | null>(null);
  const actionIndex = signal(0);
  const confirm = signal<Operation | null>(null);
  const busy = () => store.sending() || store.syncing();
  const warn = (en: string, zh: string) => store.showNotice(t("Session tree", "会话树"), t(en, zh), "warning");
  function refresh() {
    const nodes = store.call<SessionTreeNode[]>("sessions/tree", { sessionId: store.activeSessionId() ?? undefined });
    if (nodes) store.sessionTree.set(nodes);
  }
  // /tree can also be reached directly through the shell, without a slash RPC.
  refresh();
  const all = computed(() => sessionEntries(store.sessionTree(), store.activeSessionId(), store.transcript()));
  const entries = computed(() => filterEntries(all(), treeFilters[filter()], query()));
  const index = computed(() => Math.max(0, entries().findIndex(entry => entry.key === selected())));
  const current = () => entries()[index()];
  const source = () => menu() ?? current();
  const preview = () => !menu() && current() ? previewColumns(props.columns()) : 0;
  const stacked = () => !preview() && !menu() && current() && props.rows() >= 13;
  const actions = computed(() => {
    const list: { op: Operation; label: string }[] = [];
    const entry = source();
    if (!entry) return list;
    const other = entry.node.id !== store.activeSessionId();
    if (!entry.item) {
      list.push({ op: "open", label: t("Open session", "打开会话") });
      if (other) list.push({ op: "inspect", label: t("Switch session and inspect nodes", "切换到此会话并查看节点") });
      list.push({ op: "fork", label: t("Fork at tip", "从会话末尾分叉") });
      if (other) list.push({ op: "adopt", label: store.draft() || store.quotedText()
        ? t("Copy draft and quote to a new branch", "复制当前草稿和引用到新分支接续")
        : t("Continue from this tip on a new branch", "从此会话末尾新建分支接续") });
    } else if (entry.canFork) list.push({ op: "fork", label: t("Fork after reply", "保留这条回复后分叉") });
    list.push({ op: "cancel", label: t("Cancel", "取消") });
    return list;
  });
  const size = () => Math.max(1, props.rows() - 5 - (confirm() ? 3 : menu() ? actions().length + 1 : stacked() ? 3 : 0));
  const title = (e: SessionEntry) => e.node.title || e.node.id;
  const nodeLabel = (e: SessionEntry) => e.item ? `T${e.item.turn} #${e.item.seq} ${e.item.role}` : title(e);
  const body = (e: SessionEntry) => e.item ? flat(e.item.text) || e.item.tools.map(tool => tool.name).join(", ") || e.item.role
    : `${e.node.id} · ${e.node.messageCount} ${t("messages", "条消息")}`;
  const rowText = (e: SessionEntry) => e.item ? `${e.prefix}${nodeLabel(e)}  ${body(e)}`
    : `${e.prefix}${e.node.id === store.activeSessionId() ? "●" : "⎇"} ${flat(title(e))} · ${e.node.messageCount}`;
  function move(by: number) {
    if (confirm()) return;
    if (menu()) {
      const n = actions().length;
      actionIndex.update(i => (i + by + n) % n);
    } else {
      const entry = entries()[Math.max(0, Math.min(entries().length - 1, index() + by))];
      if (entry) selected.set(entry.key);
    }
  }
  function closeMenu() { batch(() => { confirm.set(null); menu.set(null); actionIndex.set(0); }); }
  function escape() {
    if (confirm()) confirm.set(null);
    else if (menu()) closeMenu();
    else if (store.notice()) store.notice.set(null);
    else if (query()) query.set("");
    else props.onBack();
  }
  function show(entry?: SessionEntry) {
    if (!entry || menu()) return;
    selected.set(entry.key);
    if (entry.item && !entry.canFork) {
      warn("This node has no branch boundary.", "此节点没有可用的分叉边界。");
      return;
    }
    batch(() => { menu.set(entry); actionIndex.set(0); });
  }
  async function run(op: Operation) {
    const target = source();
    if (op === "cancel") { closeMenu(); return; }
    if (!target || !actions().some(action => action.op === op)) {
      warn("Action unavailable on this node.", "此节点不支持该操作。");
      return;
    }
    if (busy()) { warn("Wait for synchronization to finish.", "请等待同步结束。"); return; }
    // A filter refresh or a new turn must never retarget a pending confirmation.
    const entry = all().find(e => e.key === target.key);
    if (!entry || entry.canFork !== target.canFork || entry.item?.forkAtSeq !== target.item?.forkAtSeq || entry.item?.text !== target.item?.text) {
      closeMenu(); warn("The node changed. Select it again.", "节点发生变化，请重新选择。"); return;
    }
    const sid = entry.node.id;
    if (op === "open") { props.onSelect(sid); return; }
    if (op === "inspect") {
      // Reading a different DSH log takes over the host's sole follow slot.
      // Do this only after the user explicitly selects the switch action.
      store.selectSession(sid);
      closeMenu(); query.set(""); filter.set(0); selected.set(entry.key);
      return;
    }
    if (entry.item && (store.transcript().running || store.syncError())) {
      warn("A settled transcript is required.", "请等本轮结束且同步成功后再操作。"); return;
    }
    if (confirm() !== op) { show(entry); confirm.set(op); return; }
    const draft = op === "adopt" ? store.draft() : "";
    const quote = op === "adopt" ? store.quotedText() : null;
    const child = await store.branchSession(sid, entry.item?.seq);
    closeMenu();
    if (!child || store.activeSessionId() !== child.id || child.id === sid) return;
    if (op === "adopt") {
      if (!store.draft() && !store.quotedText()) { store.draft.set(draft); store.quotedText.set(quote); }
      else warn("Existing draft preserved; nothing copied.", "已保留目标草稿，未复制。");
    }
    props.onSelect(child.id);
  }
  function enter() {
    const op = confirm() ?? actions()[actionIndex()]?.op;
    if (!menu()) show(current());
    else if (op) run(op);
  }
  function page(by: number) { if (!menu()) move(by * Math.max(1, Math.floor(size() / 2))); }
  const opts = { when: "always", overFocused: true, forFocus: true } as const;
  keymap.bind({ escape, enter }, opts);
  effect(() => {
    if (confirm()) return;
    if (menu()) return keymap.bind({ up: () => move(-1), down: () => move(1),
      f: () => run("fork"), a: () => run("adopt") }, opts);
    return keymap.bind({ up: () => move(-1), down: () => move(1), left: () => page(-1), right: () => page(1),
      pageup: () => page(-1), pagedown: () => page(1), "mod+l": refresh,
      "mod+o": () => filter.update(i => (i + 1) % treeFilters.length),
      "mod+f": () => run("fork"), "mod+b": () => run("adopt"),
    }, opts);
  });
  const previewTitle = () => (current() ? nodeLabel(current()) : "");
  const previewBody = () => (current() ? body(current()) : "");
  return (
    <View testID="tui-tree-scene" class="flex-1 bg-background px-2">
      <View class="flex-row justify-between">
        <Text class="font-mono text-xs font-bold text-foreground">
          {t("Session tree", "会话树")}
        </Text>
        <Text
          class={muted}
          style={single}
        >{`${entries().length ? index() + 1 : 0}/${entries().length} · ${treeFilters[filter()]}`}</Text>
        <Button focusable={false} onPress={escape}>
          <Text class={muted}>Esc ↩</Text>
        </Button>
      </View>
      <If
        when={!menu()}
        else={
          <Text class={muted} style={single}>
            {menu()
              ? `${title(menu()!)} · ${menu()?.item ? nodeLabel(menu()!) : menu()?.node.id}`
              : ""}
          </Text>
        }
      >
        <TuiInput
          testID="tui-tree-filter"
          autoFocus
          class="font-mono text-xs text-foreground"
          style={{ height: CELL_HEIGHT }}
          placeholder={t(
            "Search sessions or loaded messages · #seq / Tturn",
            "搜索会话或已加载消息 · #序号 / T轮次",
          )}
          value={query()}
          onChange={({ value }) => query.set(value)}
        />
      </If>
      <View class="flex-1 flex-row overflow-hidden">
        <View class="flex-1 overflow-hidden" onWheel={(e) => move(Math.sign(e.delta.y))}>
          <Each of={windowOf(entries(), index(), size())} key={(e) => e.key}>
            {(e) => (
              <Button
                focusable={false}
                selected={e().key === current()?.key}
                onPress={() => show(e())}
              >
                <Text class={e().item ? muted : plain} style={single}>
                  {`${e().key === current()?.key ? "❯ " : "  "}${truncateCells(rowText(e()), props.columns() - preview() - 4)}`}
                </Text>
              </Button>
            )}
          </Each>
          <If when={!entries().length}>
            <Text class={muted}>{t("No matching nodes", "无匹配节点")}</Text>
          </If>
        </View>
        <If when={preview() > 0}>
          <View
            testID="tui-tree-preview"
            class="border-l border-border pl-2 overflow-hidden"
            style={{ width: preview() * CELL_WIDTH }}
          >
            <Text class={plain} style={single}>
              {previewTitle()}
            </Text>
            <Text class={muted}>{previewBody()}</Text>
          </View>
        </If>
      </View>
      <If when={stacked()}>
        <View class="bg-muted">
          <Text class={plain} style={single}>
            {previewTitle()}
          </Text>
          <Text class={muted} style={{ numberOfLines: 2 }}>
            {previewBody()}
          </Text>
        </View>
      </If>
      <If when={!!menu() && !confirm()}>
        <View testID="tui-tree-menu" class="bg-muted px-2">
          <Each of={actions()} key={(a) => a.op}>
            {(a, i) => (
              <Button
                focusable={false}
                selected={i() === actionIndex()}
                onPress={() => run(a().op)}
              >
                <Text style={single}>{`${i() === actionIndex() ? "❯ " : "  "}${a().label}`}</Text>
              </Button>
            )}
          </Each>
        </View>
      </If>
      <If when={!!confirm()}>
        <Button focusable={false} testID="tui-tree-confirm" class="bg-muted" onPress={enter}>
          <Text
            class={plain}
          >{`${actions().find((a) => a.op === confirm())?.label}？ ${t("New branch only; original unchanged. Nothing will be sent.", "仅建新分支，不改原会话，不发送消息。")}`}</Text>
        </Button>
      </If>
      <Text class={muted} style={single}>
        {store.syncing()
          ? t("Loading session…", "正在加载会话…")
          : menu()
            ? t("Enter confirm · Esc cancel", "回车确认 · Esc 取消")
            : t(
                "↑↓ Move  Enter Actions  Ctrl+O Filter  Ctrl+F Fork  Ctrl+B Continue",
                "↑↓ 移动  回车操作  Ctrl+O 筛选  Ctrl+F 分叉  Ctrl+B 接续",
              )}
      </Text>
    </View>
  );
}
