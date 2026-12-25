import { batch, computed, effect, keymap, signal, Text, View } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { PreferenceCheckbox } from "./preference-checkbox";
import { TuiInput } from "../ui/tui-input";
import type { DshStore } from "../../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { localized } from "../utils/locale";
import { truncateCells } from "../utils/cells";
import { filterSettings, settingLines, settingRows, windowStart } from "./settings-model";

const plain = "font-mono text-xs text-foreground";
const muted = "font-mono text-xs text-muted-foreground";
const selected = "font-mono text-xs text-background bg-foreground font-bold";
const line = { height: CELL_HEIGHT, flexShrink: 0, overflow: "hidden" } as const;
const text = { lineHeight: CELL_HEIGHT, numberOfLines: 1 };

export function TuiSettingsScene(props: { store: DshStore; onBack: () => void }) {
  const { store } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const query = signal("");
  const editing = signal(false);
  const cursor = signal(0);
  const start = signal(0);
  const size = signal(20);
  const columns = signal(80);
  const rows = computed(() => settingRows(store.settings(), store.runtime()));
  const matches = computed(() => filterSettings(rows(), query()));
  const lines = computed(() => settingLines(matches()));
  const index = () => Math.min(cursor(), matches().length - 1);
  const current = () => matches()[index()];
  const searching = () => editing() || !!query();
  const offset = computed(() => lines().findIndex(item => item.index === index()));
  effect(() => {
    const focus = offset(), height = size(), total = lines().length;
    start.update(previous => windowStart(previous, focus, height, total));
  });
  const visible = computed(() => lines().slice(start(), start() + size()));
  const filter = (value: string) => batch(() => { query.set(value); cursor.set(0); start.set(0); });
  const general = () => batch(() => { editing.set(false); filter(""); });
  const search = () => editing.set(true);
  const tab = () => searching() ? general() : search();
  const escape = () => {
    if (store.notice()) store.notice.set(null);
    else if (searching()) general();
    else props.onBack();
  };
  const move = (by: number) => cursor.set(Math.max(0, Math.min(matches().length - 1, index() + by)));
  function activate(step = 0) {
    const row = current();
    if (!row || (step && row.kind !== "choice")) return;
    if (row.kind !== "action") store.updateSettings(row.patch(step || 1));
    else if (row.action === "help") store.overlay.set("help");
    else if (row.action === "doctor") store.executeSlashCommand("/doctor");
    else store.ensureRuntime();
  }
  effect(() => {
    if (store.overlay()) return;
    const opts = { when: "always", overFocused: true, forFocus: true } as const;
    const stopMove = keymap.bind({ up: () => move(-1), down: () => move(1),
      pageup: () => move(-Math.max(1, size() - 2)), pagedown: () => move(Math.max(1, size() - 2)),
    }, { ...opts, repeat: true });
    // While editing, leave Home/End, spaces and horizontal motion to the IME.
    const stopKeys = editing()
      ? keymap.bind({ escape, tab, "shift+tab": tab, enter: () => editing.set(false) }, opts)
      : keymap.bind({ escape, tab, "shift+tab": tab, "/": search, "mod+f": search,
          "mod+l": () => store.refreshBootstrap(), home: () => cursor.set(0), end: () => move(matches().length),
          left: () => activate(-1), right: () => activate(1), enter: () => activate(), space: () => activate(),
        }, opts);
    return () => { stopMove(); stopKeys(); };
  });
  const keys = () => editing() ? columns() < 40 ? "↑↓  Enter  Esc" : t("↑↓ Select   Enter Results   Esc Clear", "↑↓ 选择   Enter 查看结果   Esc 清空")
    : columns() < 60 ? "↑↓  ←→  Enter  /  Esc" : t("↑↓ Move   ←→ Change   Enter Select   / Search   Esc Back", "↑↓ 移动   ←→ 改值   Enter 选择   / 搜索   Esc 返回");
  return <View testID="tui-settings-scene" class="flex-1 bg-background px-2" style={{ overflow: "hidden" }}>
    <View class="flex-row justify-between" style={line}>
      <Text class="font-mono text-xs font-bold text-foreground" style={text}>{t("Settings", "设置")}</Text>
      <Text class={muted} testID="tui-settings-count" style={text}>{`${index() + 1}/${matches().length}`}</Text>
    </View>
    <View class="flex-row items-center" style={line}>
      <Tabs orientation="horizontal" class="flex-row">
        <Tab focusable={false} selected={!searching()} onPress={general} testID="tui-settings-general"><Text class="font-mono text-xs" style={text}>{t("General", "常规")}</Text></Tab>
        <Tab focusable={false} selected={searching()} onPress={search} testID="tui-settings-search"><Text class="font-mono text-xs" style={text}>{t("Search", "搜索")}</Text></Tab>
      </Tabs>
      <If when={editing()} else={<Text class={muted} style={{ ...text, flex: 1 }}>{query() ? `  / ${query()}` : "  Tab"}</Text>}>
        <TuiInput autoFocus testID="tui-settings-filter" class="flex-1 text-xs font-mono text-foreground" style={{ height: CELL_HEIGHT }}
          placeholder={t("Filter settings…", "筛选设置…")} value={query()} onChange={({ value }) => filter(value)} />
      </If>
    </View>
    <View class="flex-1 overflow-hidden" onWheel={event => move(Math.sign(event.delta.y))}
      onLayout={({ bounds }) => {
        size.set(Math.max(1, Math.floor(bounds.size.height / CELL_HEIGHT)));
        columns.set(Math.max(1, Math.floor(bounds.size.width / CELL_WIDTH)));
      }}>
      <If when={!matches().length}><Text class={muted} style={text}>{t("No matching settings", "没有匹配的设置")}</Text></If>
      <Each of={visible()} key={item => item.key}>{item => {
        const focused = () => item().index === index();
        const choose = () => { cursor.set(item().index); editing.set(false); activate(); };
        const row = () => matches()[item().index];
        const title = () => `${focused() ? "❯ " : "  "}${item().title}`;
        return <If when={item().index >= 0} else={
          <Text class={muted} style={{ ...line, ...text }}>{`─ ${item().title}`}</Text>
        }>
          <If when={row()?.kind === "toggle"} else={
            <Button testID={`tui-setting-${item().key}`} focusable={false} selected={focused()}
              onPress={choose} class={focused() ? "flex-row bg-foreground" : "flex-row"} style={line}>
              <Text class={focused() ? selected : plain} style={{ ...text, flex: 1, minWidth: 0 }}>{title()}</Text>
              <Text class={focused() ? selected : plain} style={{ ...text, flexShrink: 0 }}>
                {truncateCells(String(row()?.value ?? ""), Math.max(3, Math.floor(columns() * .55)))}
              </Text>
            </Button>
          }>
            <PreferenceCheckbox testID={`tui-setting-${item().key}`} focused={focused()}
              title={title()} checked={row()?.value === true} onChange={choose} />
          </If>
        </If>;
      }}</Each>
    </View>
    <Text class={muted} style={{ ...line, ...text, textOverflow: "clip" }}>{"─".repeat(columns())}</Text>
    <View class="flex-row" style={line}>
      <Text class={muted} style={{ ...text, flex: 1, minWidth: 0 }}>{current()?.hint ?? current()?.group ?? ""}</Text>
      <Text class={muted} style={{ ...text, flexShrink: 0 }}>{keys()}</Text>
    </View>
  </View>;
}
