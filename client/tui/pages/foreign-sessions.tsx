import { batch, computed, effect, keymap, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { ForeignListing, ForeignRow } from "../../shared/contracts/foreign";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { TuiInput } from "../ui/tui-input";
import { localized } from "../utils/locale";
import { truncateCells } from "../utils/cells";
import { foreignGroups, importRequest } from "./session-foreign";
import { windowOf } from "./session-model";
import type { SessionProps } from "./sessions";

export function ForeignSessions(props: SessionProps & { source: () => string; cycle: (by: number) => void }) {
  const store = props.store;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const listing = signal<ForeignListing | null>(null);
  const query = signal("");
  const review = signal<ForeignRow | null>(null);
  const rail = signal(false);
  const groupId = signal("");
  const cursor = signal("");
  const groups = computed(() =>
    foreignGroups(listing()?.rows ?? [], query(), store.workspaces(), store.settings().lang),
  );
  const group = computed(() => groups().find((g) => g.key === groupId()) ?? groups()[0]);
  const rows = computed(() => group()?.rows ?? []);
  const current = computed(() => rows().find(r => r.key === cursor()) ?? rows()[0]);
  const index = () => rows().findIndex(r => r.key === current()?.key);
  const groupIndex = () => groups().findIndex(g => g.key === group()?.key);
  const wide = () => props.columns() >= 84;
  const width = () => wide() ? Math.min(38, Math.floor(props.columns() * .3)) : props.columns() - 4;
  const height = () => props.rows() - (review() ? 10 : 7);
  const scanning = signal(false);
  const importing = signal(false);
  let generation = 0;
  effect(() => () => { generation++; });
  function reload() {
    if (review() || importing()) return;
    const source = props.source();
    const token = ++generation;
    const live = () => token === generation && source === props.source();
    listing.set(null);
    scanning.set(true);
    void store.requestAsync<ForeignListing>("foreign/list", { source }).then(result => {
      if (live()) listing.set(result);
    }).catch(error => {
      if (live()) store.showNotice(source, String(error), "error");
    }).finally(() => { if (live()) scanning.set(false); });
  }
  function cycle(by: number) {
    if (review() || importing()) return;
    props.cycle(by);
    if (props.source() !== "dsh") {
      batch(() => { query.set(""); groupId.set(""); cursor.set(""); rail.set(false); reload(); });
    }
  }
  function choose(key: string) { groupId.set(key); cursor.set(""); }
  function move(by: number) {
    if (review()) return;
    if (rail()) {
      const next = groups()[groupIndex() + by];
      if (next) choose(next.key);
    } else {
      const next = rows()[index() + by];
      if (next) cursor.set(next.key);
    }
  }
  function select(row: ForeignRow) {
    if (review() || importing()) return;
    batch(() => { cursor.set(row.key); rail.set(false); review.set(row); });
  }
  function enter() {
    const pending = review();
    const row = current();
    if (!pending) {
      if (rail()) rail.set(false);
      else if (row) select(row);
      return;
    }
    review.set(null);
    if (row !== pending || store.sending() || !store.runtime().connected || store.starting()) {
      store.showNotice("DSH", t("Connect and wait for the current operation to finish.", "请连接后等待当前操作完成。"), "warning");
      return;
    }
    const source = props.source();
    const token = ++generation;
    importing.set(true);
    void store
      .requestAsync<{ sessionId: string }>("foreign/import", importRequest(source, pending))
      .then(async (reply) => {
        if (token !== generation || source !== props.source()) return;
        const rows = await store.reloadSessions();
        if (token !== generation || source !== props.source()) return;
        const session = rows?.find((s) => s.id === reply.sessionId && s.backend === "dsh");
        if (session && !session.archived) props.onSelect(session.id);
        else
          store.showNotice(
            "DSH",
            t(
              "Check DSH sessions and archived copies before opening.",
              "请检查 DSH 会话及归档副本后再打开。",
            ),
            "warning",
          );
      })
      .catch((error) => {
        if (token === generation) store.showNotice(source, String(error), "error");
      })
      .finally(() => {
        if (token === generation) importing.set(false);
      });
  }
  function escape() {
    if (review()) review.set(null);
    else if (store.notice()) store.notice.set(null);
    else if (query()) query.set("");
    else props.onBack();
  }
  reload();
  keymap.bind(
    {
      escape,
      enter,
      tab: () => cycle(1),
      "shift+tab": () => cycle(-1),
      "mod+l": reload,
      up: () => move(-1),
      down: () => move(1),
      left: () => {
        if (!review()) rail.set(true);
      },
      right: () => {
        if (!review()) rail.set(false);
      },
    },
    { when: "always", overFocused: true },
  );
  return (
    <View testID="tui-foreign" class="flex-1 px-2 bg-background">
      <View class="flex-row justify-between">
        <Button focusable={false} onPress={() => cycle(1)}>
          <Text class="font-mono text-xs font-bold text-foreground">{`${props.source()}  ⇥ Tab`}</Text>
        </Button>
        <Button focusable={false} onPress={reload}>
          <Text class="font-mono text-xs text-foreground">{t("Rescan Ctrl+L", "重扫 Ctrl+L")}</Text>
        </Button>
        <Button focusable={false} onPress={escape}>
          <Text class="font-mono text-xs text-muted-foreground">Esc ↩</Text>
        </Button>
      </View>
      <TuiInput
        testID="tui-foreign-filter"
        class="font-mono text-xs text-foreground"
        style={{ height: CELL_HEIGHT }}
        autoFocus
        value={query()}
        placeholder={t("Filter title or directory", "筛选标题或目录")}
        onChange={({ value }) => {
          if (!review()) {
            query.set(value);
            choose("");
            rail.set(false);
          }
        }}
      />
      <Button
        focusable={false}
        onPress={() => {
          if (!review()) rail.set(!rail());
        }}
      >
        <Text
          class="font-mono text-xs text-muted-foreground"
          style={{ numberOfLines: 1 }}
        >{`${rail() ? "›" : "‹"} ${current()?.cwd || t("Unknown directory", "未知目录")}  ${rows().length}`}</Text>
      </Button>
      <View class="flex-1 flex-row overflow-hidden" onWheel={(e) => move(Math.sign(e.delta.y))}>
        <If when={wide() || rail()}>
          <View class="border-r border-border" style={{ width: width() * CELL_WIDTH }}>
            <Each of={windowOf(groups(), groupIndex(), height())} key={(g) => g.key}>
              {(g) => (
                <Button
                  focusable={false}
                  selected={rail() && group()?.key === g().key}
                  onPress={() => {
                    if (!review()) {
                      choose(g().key);
                      rail.set(false);
                    }
                  }}
                >
                  <Text
                    class={
                      group()?.key === g().key
                        ? "font-mono text-xs font-bold text-foreground"
                        : "font-mono text-xs text-muted-foreground"
                    }
                    style={{ numberOfLines: 1 }}
                  >
                    {`${group()?.key === g().key ? (rail() ? "❯ " : "• ") : "  "}${truncateCells(g().title || t("Unknown", "未知"), Math.max(1, width() - 9))} ${g().rows.length}`}
                  </Text>
                </Button>
              )}
            </Each>
          </View>
        </If>
        <If when={wide() || !rail()}>
          <View class="flex-1 px-2">
            <Each of={windowOf(rows(), index(), Math.floor(height() / 2))} key={(r) => r.key}>
              {(r) => (
                <Button
                  focusable={false}
                  selected={!rail() && current()?.key === r().key}
                  onPress={() => select(r())}
                >
                  <View>
                    <Text style={{ numberOfLines: 1 }}>
                      {`${!rail() && current()?.key === r().key ? "❯ " : "  "}${r().title}`}
                    </Text>
                    <Text
                      class="font-mono text-xs text-muted-foreground"
                      style={{ numberOfLines: 1 }}
                    >{`  ${new Date(r().updatedAt).toLocaleString()} ${r().cwd && !r().present ? t("Missing directory", "目录不存在") : ""}`}</Text>
                  </View>
                </Button>
              )}
            </Each>
          </View>
        </If>
      </View>
      <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
        {importing()
          ? t("Importing…", "导入中…")
          : scanning()
            ? t("Scanning…", "扫描中…")
            : !listing()
              ? t("Scan failed", "扫描失败")
              : (!groups().length ? t("No matching sessions  ", "无匹配会话  ") : "") +
                (listing()?.truncated ? t("Scan limited  ", "扫描已达上限  ") : "") +
                (listing()?.skipped ? `${t("Skipped", "跳过")} ${listing()?.skipped}` : "")}
      </Text>
      <If
        when={!!review()}
        else={
          <Text class="font-mono text-xs text-muted-foreground">
            {t(
              "Tab source  ←→ pane  ↑↓ move  Enter import",
              "Tab 来源  ←→ 切栏  ↑↓ 选择  回车导入",
            )}
          </Text>
        }
      >
        <View testID="tui-foreign-review" class="px-2 bg-muted">
          <Text class="font-mono text-xs font-bold text-foreground" style={{ numberOfLines: 1 }}>
            {t("Import and open in DSH? ", "确认导入并在 DSH 打开？")}
            {review()?.title}
          </Text>
          <Text class="font-mono text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
            {t(
              "Text only. Reopens existing copy without syncing.",
              "仅导入文本；已有副本直接打开，不同步更新。",
            )}
          </Text>
          <View class="flex-row">
            <Button focusable={false} onPress={escape}>
              <Text class="font-mono text-xs text-foreground">
                {t("Esc Cancel   ", "Esc 取消   ")}
              </Text>
            </Button>
            <Button testID="tui-foreign-confirm" focusable={false} onPress={enter}>
              <Text class="font-mono text-xs text-foreground">
                {t("Enter Confirm", "回车确认")}
              </Text>
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}
