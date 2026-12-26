import { computed, keymap, Scroll, setColorScheme, signal, Text, View } from "nsh";
import { Checkbox, Input } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import type { ConfigApplied, ConfigPreview } from "../../shared/contracts/config-import";
import { Button, CheckboxMark, checkboxLook, inputLook, terminal } from "../gallery-ui/index";
import { applyParams, selectDefaults, toggleSelection } from "./config-import-selection";
import { modalEscape } from "./modal-escape";

export function ConfigImport(props: { store: DshStore; onClose: () => void }) {
  const t = (en: string, zh: string) => props.store.settings().lang === "zh-CN" ? zh : en;
  const code = signal("");
  const plan = signal<ConfigPreview | null>(null);
  const selected = signal<string[]>([]);
  const result = signal<ConfigApplied | null>(null);
  const undoConfirm = signal(false);
  const undoFailed = signal(false);
  function undo() {
    const token = result()?.undo;
    if (!token) return;
    if (!undoConfirm()) { undoConfirm.set(true); return; }
    undoConfirm.set(false);
    if (!props.store.call("share/configUndo", { token, confirmed: true })) { undoFailed.set(true); return; }
    props.store.refreshBootstrap();
    if (!terminal) setColorScheme(props.store.settings().colorScheme);
    close();
    props.store.showNotice("/config-import", t("Import undone", "已撤回本次导入"));
  }
  const failed = signal(false);
  const page = signal(0);
  const size = terminal ? 5 : 10;
  const rows = computed(() => (plan()?.changes ?? []).slice(page() * size, (page() + 1) * size));
  const pages = () => Math.ceil((plan()?.changes.length ?? 0) / size);
  function edit(value: string) {
    code.set(value);
    plan.set(null);
    selected.set([]);
    failed.set(false);
    page.set(0);
  }
  function close() { edit(""); props.onClose(); }
  modalEscape(() => true, close);
  function preview() {
    if (!code().trim() || result()) return;
    const next = props.store.call<ConfigPreview>("share/configPreview", { code: code() });
    failed.set(!next);
    plan.set(next);
    selected.set(next ? selectDefaults(next) : []);
    page.set(0);
  }
  function apply() {
    const params = applyParams(code(), plan(), selected());
    if (!params || result()) return;
    const done = props.store.call<ConfigApplied>("share/configApply", params);
    edit("");
    if (!done) { failed.set(true); return; }
    result.set(done);
    props.store.refreshBootstrap();
    if (!terminal) setColorScheme(props.store.settings().colorScheme);
  }
  const toggle = (id: string) => selected.set(toggleSelection(selected(), id));
  const prev = () => page.set(Math.max(0, page() - 1));
  const next = () => page.set(Math.max(0, Math.min(pages() - 1, page() + 1)));
  if (terminal) {
    const pick = (i: number) => () => { const row = rows()[i]; if (row) toggle(row.id); };
    keymap.bind({ "1": pick(0), "2": pick(1), "3": pick(2), "4": pick(3), "5": pick(4),
      left: prev, right: next, "ctrl+enter": apply }, { when: "notEditing" });
  }
  return <View class={terminal ? "gap-1" : "gap-3"} testID="config-import">
    <Text class="font-semibold text-foreground">{t("Import configuration", "导入配置")}</Text>
    <If when={!result()}>
      <If when={!plan()}>
        <Text class="text-muted-foreground">{t("Paste exported NSH JSON or a dsh-go profile code. Preview is read-only.", "粘贴 NSH 导出的 JSON 或 dsh-go 配置码。预览不会写入。")}</Text>
        <Input {...inputLook()} masked autoComplete="off" autoCorrect={false} autoCapitalize="none" value={code()} placeholder={t("Configuration code", "配置分享码")}
          onChange={({ value }) => edit(value)} onSubmit={preview} />
      </If>
      <If when={failed()}><Text class="text-destructive">{t("Import unavailable. Check the code and preview again.", "导入失败，请检查分享码并重新预览。")}</Text></If>
      <If when={plan()}>
        <Text class="text-muted-foreground">{`${t("Unchanged", "未变")} ${plan()?.unchanged} · ${t("Protected or unsupported", "受保护或不支持")} ${plan()?.skipped}`}</Text>
        <Text class="text-muted-foreground">{t("Backup before applying. New channels stay disabled. No credentials or executable imports.", "应用前自动备份。新增渠道保持禁用，不导入凭据或可执行配置。")}</Text>
        <If when={!pages()}><Text>{t("No applicable changes", "没有可应用的变更")}</Text></If>
        <Scroll class={terminal ? "max-h-40" : "max-h-64"}>
          <Each of={rows()} key={row => row.id}>{(row, index) => (
            <Checkbox {...checkboxLook()} class="flex-row items-center gap-2 py-1" checked={selected().includes(row().id)}
              indicator={<CheckboxMark mark={selected().includes(row().id) ? "check" : null} />} onChange={() => toggle(row().id)}>
              <Text class="flex-1 text-foreground">{`${terminal ? `${index() + 1}. ` : ""}${row().label}  ${row().kind === "channel" ? t("Add disabled", "新增禁用") : String(row().before ?? "—")} → ${row().after}`}</Text>
            </Checkbox>
          )}</Each>
        </Scroll>
        <If when={pages() > 1}><View class="flex-row items-center gap-2">
          <Button variant="ghost" label="←" disabled={!page()} onPress={prev} />
          <Text>{`${page() + 1} / ${pages()}`}</Text>
          <Button variant="ghost" label="→" disabled={page() + 1 >= pages()} onPress={next} />
        </View></If>
      </If>
    </If>
    <If when={result()}><Text class="text-foreground">{`${t("Applied", "已应用")} ${result()?.applied}\n${t("Backup", "备份")} · ${result()?.backup}`}</Text></If>
    <View class="flex-row items-center gap-2">
      <Button variant="ghost" label={t("Close", "关闭")} onPress={close} />
      <If when={result()}><Button variant="secondary" label={undoConfirm() ? t("Confirm undo", "确认撤回") : t("Undo import", "撤回导入")} onPress={undo}/></If>
      <If when={undoFailed()}><Text>{t("Cannot undo. Check for later changes.", "无法撤回，请检查后续变更。")}</Text></If>
      <If when={!plan() && !result()}><Button label={t("Preview", "预览")} disabled={!code().trim()} onPress={preview} /></If>
      <If when={plan()}>
        <Button variant="secondary" label={t("Back", "返回")} onPress={() => edit("")} />
        <Button label={`${t("Apply", "应用")} (${selected().length})${terminal ? " Ctrl+Enter" : ""}`} disabled={!selected().length} onPress={apply} />
      </If>
    </View>
  </View>;
}
