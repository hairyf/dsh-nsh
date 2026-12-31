import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Input, NumberInput } from "nsh/base";
import {
  Actions,
  Note,
  Page,
  SettingsRow,
  translator,
} from "../../../../../client/app/pages/layout";
import { Choice, Flag } from "../../../../../client/app/features/providers/controls";
import {
  Button,
  Card,
  inputLook,
  numberInputClasses,
  numberInputText,
  numberInputSteps,
} from "../../../../../client/components/gallery-ui";
import type {
  PluginSettingsPageProps,
  PluginSettingsSection,
} from "../../../../../client/inject/app-types";
import { dynamicSettings } from "../../../../../client/inject/dynamic";
import { botApi } from "../../shared/api";
import {
  accepts,
  catalog,
  loadSettings,
  type Catalog,
  type Value,
} from "../../shared/intent/catalog";
import type { Translate } from "../contracts";
import {
  changed,
  commit,
  hasSecret,
  preview,
  propose,
  validChange,
  type Change,
  type Row,
} from "./plan";

export function intentSettings(t: Translate): PluginSettingsSection[] {
  return [
    {
      id: "intent",
      icon: "spark",
      title: t("设置助手", "Settings assistant"),
      detail: t("用自然语言查找和调整设置", "Find and change settings in your own words"),
      keywords: "设置助手 建议 语言 settings assistant suggestions",
      render: (props) => <SettingsAssistant {...props} />,
    },
  ];
}

function Editor(p: {
  row: Row;
  disabled: boolean;
  change: (value: Value) => void;
  models: Catalog["models"];
  t: Translate;
  open: (page: string) => void;
}) {
  const spec = () => p.row.control.spec;
  const value = () => (p.row.value === undefined ? spec().value : p.row.value);
  const options = () =>
    spec().kind === "model"
      ? [
          ...(spec().nullable
            ? [{ value: "", title: p.t("跟随默认模型", "Inherit default") }]
            : []),
          ...p.models.map((m) => ({ value: m.ref, title: m.name + " · " + m.ref })),
        ]
      : (spec().options ?? []).map(([key, title]) => ({ value: key, title }));
  function previous() {
    const old = spec().value;
    if (old === null && spec().kind === "text") return p.t("未设置", "Unset");
    if (typeof old === "boolean") return old ? p.t("开启", "On") : p.t("关闭", "Off");
    return options().find((item) => item.value === (old ?? ""))?.title ?? String(old);
  }
  function detail() {
    if (!changed(p.row)) return;
    const current = p.t("当前值 · ", "Current · ") + previous();
    if (spec().id === "liveEngine" && value() !== "cascade")
      return (
        current +
        p.t("。通话音频将交由所选提供商处理。", ". The selected provider will process call audio.")
      );
    return current;
  }
  return (
    <SettingsRow
      label={spec().name}
      inline={spec().kind === "switch" || spec().kind === "open"}
      detail={detail()}
    >
      <If when={spec().kind === "open"}>
        <Button
          label={p.t("打开", "Open")}
          size="small"
          variant="secondary"
          disabled={p.disabled}
          onPress={() => p.open(p.row.control.page!)}
        />
      </If>
      <If when={spec().kind === "switch"}>
        <Flag
          hideLabel
          label={spec().name}
          value={value() === true}
          change={p.change}
          disabled={p.disabled}
        />
      </If>
      <If when={spec().kind === "number"}>
        <NumberInput
          accessibilityLabel={spec().name}
          value={Number(value())}
          min={spec().min}
          max={spec().max}
          step={spec().step}
          disabled={p.disabled}
          class={numberInputClasses.frame}
          inputStyle={numberInputText()}
          {...numberInputSteps("split", "w-8", 14)}
          onChange={({ value }) => {
            if (value != null) p.change(value);
          }}
        />
      </If>
      <If when={spec().kind === "text"}>
        <Input
          {...inputLook()}
          accessibilityLabel={spec().name}
          testID={"bot-intent-edit-" + spec().id}
          value={String(value() ?? "")}
          readonly={p.disabled}
          autoComplete="off"
          onChange={({ value }) => p.change(value === "" && spec().nullable ? null : value)}
        />
      </If>
      <If when={spec().kind === "choice" || spec().kind === "model"}>
        <Choice
          settings
          label={spec().name}
          items={options()}
          disabled={p.disabled}
          value={String(value() ?? "")}
          change={(key) => p.change(key || null)}
        />
      </If>
    </SettingsRow>
  );
}

function SettingsAssistant(p: PluginSettingsPageProps) {
  const { store } = p;
  const t = translator(store);
  const api = botApi(store);
  const query = signal("");
  const snapshot = signal<Catalog | undefined>(undefined);
  const suggested = signal<Row[] | undefined>(undefined);
  const undo = signal<Change[]>([]);
  const error = signal(""),
    note = signal("");
  const busy = signal<"load" | "ask" | "save" | undefined>(undefined);
  const secret = () => hasSecret(query());
  const invalid = () => !query().trim() || query().length > 2000 || secret();
  const rows = computed(() => {
    const state = snapshot();
    if (!state || invalid()) return [];
    return suggested() ?? preview(state, query());
  });
  const changes = computed(() => rows().filter(changed));
  const badValue = computed(() =>
    changes().some((change) => !validChange(change, snapshot()?.models ?? [])),
  );
  let generation = 0;
  let suggestedAt = 0;
  let currentDevice = "";
  const owner = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  function begin(phase: "load" | "ask" | "save") {
    const ticket = ++generation;
    const device = owner(),
      registry = dynamicSettings.rows(store);
    busy.set(phase);
    error.set("");
    note.set("");
    return () =>
      ticket === generation &&
      device === owner() &&
      store.engineReady() &&
      registry === dynamicSettings.rows(store);
  }
  async function fresh() {
    const { team, voice } = await loadSettings(api);
    const state = catalog(store, api, team, voice, dynamicSettings.entries(store), t);
    if (!p.openSettings && !p.navigate) state.controls.delete("go:providers");
    return state;
  }
  function reset(text = "") {
    ++generation;
    suggestedAt = 0;
    query.set(text);
    suggested.set(undefined);
    undo.set([]);
    busy.set(undefined);
    error.set("");
    note.set("");
  }
  async function refresh() {
    const active = begin("load");
    try {
      const next = await fresh();
      if (active()) snapshot.set(next);
    } catch {
      if (active()) error.set(t("无法加载设置。", "Could not load settings."));
    } finally {
      if (active()) busy.set(undefined);
    }
  }
  effect(() => {
    const device = owner();
    dynamicSettings.rows(store);
    const ready = store.engineReady();
    untracked(() => {
      reset(ready && device === currentDevice ? query() : "");
      currentDevice = device;
      snapshot.set(undefined);
      if (ready) void refresh();
      else error.set(t("连接设备后重试。", "Connect to a device to try again."));
    });
  });
  cleanup(() => {
    ++generation;
  });
  async function ask() {
    const catalog = snapshot();
    if (busy() || invalid() || !catalog || catalog.readOnly) return;
    const active = begin("ask");
    suggested.set(undefined);
    undo.set([]);
    try {
      const state = await fresh();
      if (!active()) return;
      snapshot.set(state);
      if (state.readOnly) return;
      const phrase = query().trim().toLowerCase();
      const exact = Array.from(state.controls.values()).filter(
        (entry) => entry.spec.name.toLowerCase() === phrase,
      );
      if (exact.length) {
        suggested.set(exact.map((control) => ({ control })));
        return;
      }
      if (!state.models.length) {
        note.set(t("添加可用模型后可生成建议。", "Add a model to get suggestions."));
        return;
      }
      const plan = await propose(api, state, query());
      if (!active()) return;
      suggestedAt = Date.now();
      if (plan.rows.length) suggested.set(plan.rows);
      note.set(plan.note || (rows().length ? "" : t("没有匹配的设置。", "No matching settings.")));
    } catch {
      if (active())
        error.set(
          t(
            "未能生成建议，请检查默认模型或直接调整匹配项。",
            "Could not get suggestions. Check the default model or edit the matches below.",
          ),
        );
    } finally {
      if (active()) busy.set(undefined);
    }
  }
  async function save(revert = false) {
    const selected = revert ? undo() : changes();
    if (!selected.length || busy() || snapshot()?.readOnly || (!revert && badValue())) return;
    const active = begin("save");
    try {
      const result = await commit(selected, fresh, active);
      if (!active()) return;
      if (result.conflict) {
        suggested.set(undefined);
        undo.set([]);
        error.set(t("设置已变化，请重新检查建议。", "Settings changed. Review a new suggestion."));
      } else {
        undo.set(revert ? result.failed : [...undo(), ...result.undo]);
        if (!revert) suggested.set(result.failed);
        if (result.failed.length)
          error.set(
            t("部分设置保存失败，请重试。", "Some settings could not be saved. Try again."),
          );
        else
          note.set(
            revert ? t("已撤销更改。", "Changes undone.") : t("已保存设置。", "Settings saved."),
          );
      }
      const next = await fresh();
      if (active()) snapshot.set(next);
    } catch {
      if (active())
        error.set(t("无法核对最新设置，请重试。", "Could not check current settings. Try again."));
    } finally {
      if (active()) busy.set(undefined);
    }
  }
  function edit(id: string, value: Value) {
    const state = snapshot();
    const setting = state?.controls.get(id);
    if (
      !state ||
      state.readOnly ||
      busy() ||
      !setting ||
      (setting.spec.kind !== "text" && !accepts(setting.spec, value, state.models))
    )
      return;
    suggested.set(rows().map((row) => (row.control.spec.id === id ? { ...row, value } : row)));
  }
  const ready = () => !!snapshot() && !snapshot()?.readOnly;
  const blocked = () => !ready() || !!busy();
  const hint = t("想调整哪些设置？", "What would you like to change?");
  const providers = () => {
    if (p.openSettings) p.openSettings("providers");
    else p.navigate?.("providers");
  };
  const submit = () => {
    if (changes().length) {
      if (Date.now() - suggestedAt >= 350) void save();
    } else if (!undo().length) void ask();
  };
  return (
    <Page id="ds-bot-intent" title={t("设置助手", "Settings assistant")} compact={p.compact}>
      <View style={{ gap: 8 }}>
        <Input
          {...inputLook()}
          testID="bot-intent-input"
          accessibilityLabel={hint}
          placeholder={hint}
          value={query()}
          readonly={busy() === "save"}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          onChange={({ value }) => {
            if (busy() === "save") return;
            if (!snapshot()) query.set(value);
            else reset(value);
          }}
          submitBehavior="submit"
          onSubmit={submit}
        />
        <If when={snapshot()?.readOnly}>
          <Note text={t("当前团队为只读。", "This team is read-only.")} />
        </If>
        <If when={secret()}>
          <Note error text={t("请移除密钥或密码。", "Remove any keys or passwords.")} />
        </If>
        <If when={query().length > 2000}>
          <Note error text={t("请求最多 2000 个字符。", "Use at most 2,000 characters.")} />
        </If>
        <If when={badValue()}>
          <Note
            error
            text={t(
              "请检查名称或角色的长度和格式，移除密钥。",
              "Check names and labels for length, format and secrets.",
            )}
          />
        </If>
        <If when={!!error()}>
          <Note error text={error()} />
        </If>
        <If when={!!note()}>
          <Note text={note()} />
        </If>
        <Actions>
          <If
            when={
              (!!p.openSettings || !!p.navigate) &&
              (!snapshot()?.models.length || !!error() || secret())
            }
          >
            <Button
              variant="secondary"
              testID="bot-intent-providers"
              label={t("提供商", "Providers")}
              onPress={providers}
              disabled={!!busy()}
            />
          </If>
          <If when={!!query() && busy() !== "load"}>
            <Button
              testID="bot-intent-cancel"
              label={t("取消", "Cancel")}
              variant="ghost"
              disabled={busy() === "save"}
              onPress={() => (snapshot() ? reset() : query.set(""))}
            />
          </If>
          <If when={busy() === "load"}>
            <Note text={t("正在加载设置…", "Loading settings…")} />
          </If>
          <If when={!snapshot() && !!error()}>
            <Button
              testID="bot-intent-reload"
              label={t("重试", "Retry")}
              disabled={!store.engineReady()}
              onPress={() => void refresh()}
            />
          </If>
          <If when={snapshot() && !changes().length && !undo().length}>
            <Button
              testID="bot-intent-ask"
              label={
                busy() === "ask"
                  ? t("正在生成…", "Thinking…")
                  : error()
                    ? t("重试", "Retry")
                    : t("生成建议", "Suggest changes")
              }
              disabled={blocked() || invalid()}
              onPress={() => void ask()}
            />
          </If>
        </Actions>
      </View>
      <If when={!!rows().length}>
        <Card flush>
          <Each of={rows()} key={(row) => row.control.spec.id}>
            {(row) => (
              <Editor
                t={t}
                row={row()}
                models={snapshot()?.models ?? []}
                disabled={row().control.page ? !!busy() : blocked()}
                change={(value) => edit(row().control.spec.id, value)}
                open={(page) => (page === "providers" ? providers() : p.select(page))}
              />
            )}
          </Each>
        </Card>
      </If>
      <Actions end>
        <If when={!!undo().length}>
          <Button
            variant="secondary"
            testID="bot-intent-undo"
            label={t("撤销", "Undo")}
            disabled={blocked()}
            onPress={() => void save(true)}
          />
        </If>
        <If when={!!changes().length}>
          <Button
            testID="bot-intent-save"
            label={
              busy() === "save"
                ? t("正在保存…", "Saving…")
                : t("确认应用 " + changes().length + " 项", "Apply " + changes().length)
            }
            disabled={blocked() || badValue()}
            onPress={() => void save()}
          />
        </If>
      </Actions>
    </Page>
  );
}
