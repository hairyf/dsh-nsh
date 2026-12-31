import { computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { LoggingSettings } from "../../shared/contracts/rpc";
import { crashLabel, createDiagnostics, logLevels } from "../../shared/diagnostics";
import { CELL_WIDTH } from "../config";
import { preferenceColumn, PreferenceRow } from "../ui/preference-row";
import { localized } from "../utils/locale";

type Row = { id: string; label: string; value?: string | boolean; run: (step: number) => void };

export function TuiDiagnostics(props: { store: DshStore; onBack: () => void }) {
  const { store } = props;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const d = createDiagnostics(store);
  const cursor = signal(0);
  const columns = signal(80);
  const history = signal(false);
  const cancel = () => {
    d.confirm.set(null);
    cursor.set(0);
  };
  const rows = computed<Row[]>(() => {
    if (d.confirm() !== null)
      return [
        { id: "cancel", label: t("Cancel", "取消"), run: cancel },
        {
          id: "confirm",
          label: t("Export", "继续导出"),
          run: () => {
            cursor.set(0);
            void d.exportBundle();
          },
        },
      ];
    const refresh = { id: "reload", label: t("Refresh", "刷新"), run: () => void d.load(true) };
    const info = d.info();
    if (!info) return [refresh];
    const index = logLevels.findIndex((level) => level.value === info.level);
    return [
      {
        id: "level",
        label: t("Log level", "日志级别"),
        value: "‹ " + logLevels[index].title + " ›",
        run: (step: number) => {
          const next = logLevels[(index + step + logLevels.length) % logLevels.length];
          void d.update({ level: next.value as LoggingSettings["level"] });
        },
      },
      {
        id: "sensitive",
        label: t("Include sensitive context", "包含敏感上下文"),
        value: info.includeSensitive,
        run: () => void d.update({ includeSensitive: !info.includeSensitive }),
      },
      { id: "open", label: t("Open local logs", "打开本机日志目录"), value: info.dir, run: d.open },
      {
        id: "export",
        label: t("Export diagnostics bundle", "导出诊断包"),
        value: "ZIP",
        run: () => {
          d.prepare();
          cursor.set(0);
        },
      },
      {
        id: "history",
        label: t("Crash history & recovery", "崩溃历史与异常恢复"),
        value: String(info.crashes.length),
        run: () => history.set(!history()),
      },
      refresh,
    ];
  });
  const move = (step: number) =>
    cursor.set(Math.max(0, Math.min(rows().length - 1, cursor() + step)));
  function activate(index: number, step = 0) {
    if (d.busy()) return;
    const row = rows()[index];
    if (!row || (step && row.id !== "level")) return;
    cursor.set(index);
    row.run(step || 1);
  }
  effect(() => {
    if (store.overlay()) return;
    return keymap.bind(
      {
        escape: () => (d.confirm() !== null ? cancel() : props.onBack()),
        up: () => move(-1),
        down: () => move(1),
        left: () => activate(cursor(), -1),
        right: () => activate(cursor(), 1),
        enter: () => activate(cursor()),
        space: () => activate(cursor()),
      },
      { when: "always", overFocused: true, forFocus: true },
    );
  });
  const width = computed(() => preferenceColumn(rows().map((row) => row.label)));
  return (
    <Scroll
      testID="tui-diagnostics"
      class="flex-1 bg-background px-2"
      onLayout={({ bounds }) => columns.set(Math.floor(bounds.size.width / CELL_WIDTH))}
    >
      <Text class="font-mono text-xs font-bold text-foreground">
        {t("Logs & diagnostics", "日志与诊断")}
      </Text>
      <If when={d.confirm() !== null}>
        <Text class="font-mono text-xs text-warn">{d.warning()}</Text>
      </If>
      <Each of={rows()} key={(row) => row.id}>
        {(row, index) => (
          <PreferenceRow
            testID={"tui-logging-" + row().id}
            title={row().label}
            value={row().value}
            column={width()}
            columns={columns()}
            focused={cursor() === index()}
            onPress={() => activate(index())}
          />
        )}
      </Each>
      <If when={d.busy()}>
        <Text>{t("Working…", "处理中…")}</Text>
      </If>
      <If when={d.error()}>
        <Text class="text-destructive">{d.error()}</Text>
      </If>
      <If when={d.message()}>
        <Text>{d.message()}</Text>
      </If>
      <If when={d.exported()}>
        <Text>{d.exported()}</Text>
      </If>
      <If when={d.confirm() === null ? d.info() : null}>
        {(info) => (
          <View>
            <If when={rows()[cursor()]?.id === "sensitive"}>
              <Text>
                {t(
                  "Records prompts, model replies and tool arguments. Enable only for troubleshooting.",
                  "记录提示词、模型回复与工具参数，仅建议排障时开启。",
                )}
              </Text>
            </If>
            <If when={rows()[cursor()]?.id === "open"}>
              <Text>{info().dir}</Text>
            </If>
            <If when={history()}>
              <If when={!info().crashes.length}>
                <Text>{t("No unexpected exits", "暂无异常退出记录")}</Text>
              </If>
              <Each of={info().crashes}>
                {(crash) => (
                  <Text>
                    {new Date(crash().at).toLocaleString()} ·{" "}
                    {crashLabel(crash().stage, store.settings().lang === "zh-CN")} ·{" "}
                    {crash().reason} · {crash().dir}
                  </Text>
                )}
              </Each>
              <If
                when={info().recovery}
                else={<Text>{t("No automatic recovery recorded", "暂无自动恢复记录")}</Text>}
              >
                {(record) => (
                  <Text>
                    {t("Automatic recovery", "自动恢复")} · {new Date(record().at).toLocaleString()}{" "}
                    · {record().source || t("Defaults", "默认配置")} · {t("Original", "原文件")}{" "}
                    {record().preserved} ({record().line}, {record().column})
                  </Text>
                )}
              </If>
            </If>
          </View>
        )}
      </If>
      <Text class="font-mono text-xs text-muted-foreground">
        {t("↑↓ Move  ←→ Change  Enter Select  Esc Back", "↑↓ 移动  ←→ 改值  Enter 选择  Esc 返回")}
      </Text>
    </Scroll>
  );
}
