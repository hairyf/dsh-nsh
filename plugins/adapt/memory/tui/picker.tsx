import { computed, effect, keymap, linkedSignal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { TerminalOverlayProps } from "../../../../client/inject/terminal-actions";
import { CELL_HEIGHT } from "../../../../client/tui/config";
import { Line } from "../../../../client/tui/side-panel/surface";
import { labels, memoryController, scopeLabel } from "../controller";

export function MemoryPicker(p: TerminalOverlayProps) {
  const c = memoryController(p.store);
  const { t } = c;
  const device = p.store.deviceScope();
  const cursor = linkedSignal(() => {
    c.scope();
    return 0;
  });
  const detail = linkedSignal(() => {
    c.scope();
    return false;
  });
  const selected = computed(() => c.rows()[cursor()]);
  const limit = () => Math.max(1, Math.min(14, p.rows() - 7));
  const offset = () => Math.max(0, cursor() - limit() + 1);
  effect(() => {
    if (device !== p.store.deviceScope() || !p.store.engineReady()) p.onClose();
  });
  function step(delta: number) {
    if (!detail()) cursor.set(Math.max(0, Math.min(c.rows().length - 1, cursor() + delta)));
  }
  function scope(delta: number) {
    const items = c.scopes();
    if (c.busy() || !items.length) return;
    const index = items.findIndex((item) => item.id === c.scope());
    c.select(items[(index + delta + items.length) % items.length].id);
  }
  async function review(ignore = false) {
    const row = selected();
    if (c.busy() || !detail() || c.selected()?.readOnly || row?.kind !== "rule") return;
    if (ignore && row.state !== "pending") return;
    const ok = await c.run(ignore ? "ignore" : "state", {
      id: row.id,
      version: row.version,
      value: row.state === "enabled" ? "disabled" : "enabled",
    });
    if (ok) {
      detail.set(false);
      cursor.set(0);
    }
  }
  const back = () => (detail() ? detail.set(false) : p.onClose());
  keymap.bind(
    {
      escape: back,
      "ctrl+c": back,
      up: () => step(-1),
      down: () => step(1),
      left: () => scope(-1),
      right: () => scope(1),
      pageup: () => step(-limit()),
      pagedown: () => step(limit()),
      enter: () => {
        if (c.busy()) return;
        if (c.error() || (!selected() && c.scopeError())) void c.run("scopes");
        else if (selected()) detail.set(!detail());
      },
      r: () => {
        if (!c.busy() && c.scopeError()) void c.run("scopes");
      },
      a: () => void review(),
      i: () => void review(true),
    },
    { when: "always", overFocused: true, forFocus: true },
  );
  return (
    <View
      testID="tui-memory"
      class="absolute inset-x-0 bottom-0 border border-foreground bg-background px-2"
      style={{ maxHeight: Math.max(5, p.rows() - 1) * CELL_HEIGHT }}
    >
      <Line
        bold
        text={t("记忆", "Memory") + " · " + (c.selected() ? scopeLabel(c.selected()!, t) : "…")}
      />
      <If when={c.busy()}>
        <Line dim text={t("加载中…", "Loading…")} />
      </If>
      <If when={!!c.error()}>
        <Line text={c.error() + t(" · Enter 重试", " · Enter retry")} />
      </If>
      <If when={!!c.scopeError()}>
        <Line text={c.scopeError() + t(" · R 重试", " · R retry")} />
      </If>
      <If when={!c.busy() && !c.error() && !c.scopeError() && !c.rows().length}>
        <Line dim text={t("暂无记忆", "No memories yet")} />
      </If>
      <If
        when={detail() ? selected() : undefined}
        else={
          <Each of={c.rows().slice(offset(), offset() + limit())} key={(row) => row.id}>
            {(row) => (
              <Button
                testID={"tui-memory-" + row().id}
                focusable={false}
                selected={selected()?.id === row().id}
                onPress={() => {
                  cursor.set(c.rows().indexOf(row()));
                  detail.set(true);
                }}
              >
                <Line
                  text={
                    (selected()?.id === row().id ? "❯ " : "  ") +
                    labels(t)[row().section ?? row().kind] +
                    " · " +
                    (row().title || row().text)
                  }
                />
              </Button>
            )}
          </Each>
        }
      >
        {(item) => (
          <>
            <Text style={{ numberOfLines: limit() }}>{item().text}</Text>
            <If when={item().kind === "rule" && !c.selected()?.readOnly}>
              <Line
                bold
                text={
                  item().state === "pending"
                    ? t("A 采纳 · I 忽略", "A accept · I ignore")
                    : item().state === "enabled"
                      ? t("A 停用", "A disable")
                      : t("A 启用", "A enable")
                }
              />
            </If>
          </>
        )}
      </If>
      <Line
        dim
        text={t(
          "← → 范围 · ↑ ↓ 选择 · Enter 详情 · Esc 返回",
          "← → scope · ↑ ↓ select · Enter details · Esc back",
        )}
      />
    </View>
  );
}
