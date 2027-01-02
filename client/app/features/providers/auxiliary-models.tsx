import { auxiliaryModelOwners } from "../../../registry/catalog";
import { isAdapterActive } from "../../../inject/activation";
import { computed, effect, linkedSignal, signal, View } from "nsh";
import { Button, Card } from "../../../components/gallery-ui/index";
import {
  auxiliaryRows,
  type AuxiliaryCatalog,
  type AuxiliarySettings,
  type ModelSetting,
} from "../../../shared/auxiliary-models";
import { SettingsRow, Note, translator, type PageProps } from "../../pages/layout";
import { ConversationSelector } from "../../ui/palette";

export function AuxiliaryModels(props: Pick<PageProps, "store">) {
  const { store } = props;
  const t = translator(store);
  const retry = signal(0);
  let generation = 0;
  const rpc = <T,>(method: string, args: object = {}) =>
    store.requestAsync<T>("dsh/rpc", { method, args });
  const owner = computed(() =>
    store.runtime().connected ? JSON.stringify([store.deviceScope(), store.runtime().dshPid]) : "",
  );
  const request = computed(() => ({ active: owner(), attempt: retry() }));
  const data = linkedSignal<{ catalog: AuxiliaryCatalog; settings: AuxiliarySettings } | null>(
    () => {
      request();
      return null;
    },
  );
  const error = linkedSignal((): string => {
    request();
    return "";
  });
  const busy = linkedSignal(() => !!request().active);
  const ownerOf = (ns: string) => auxiliaryModelOwners.find((meta) => meta.auxiliaryModels?.[ns]);
  const rows = computed(() => {
    const current = data();
    return current
      ? auxiliaryRows(current.catalog, current.settings, store.settings().lang === "zh-CN").filter(
          (row) => {
            const meta = ownerOf(row.setting.ns);
            return !meta || isAdapterActive(store, meta);
          },
        )
      : [];
  });
  effect(() => {
    if (!request().active) return;
    const token = ++generation;
    void Promise.all([
      rpc<AuxiliaryCatalog>("models/catalog"),
      rpc<AuxiliarySettings>("settings/describe"),
    ])
      .then(([catalog, settings]) => {
        if (token !== generation) return;
        const namespaces = settings.namespaces.filter(
          (row) => row.ns.startsWith("auxiliary-model") && row.ns !== "auxiliary-model-translation",
        );
        data.set({ catalog, settings: { writable: settings.writable, namespaces } });
      })
      .catch((cause) => {
        if (token === generation) error.set(String(cause));
      })
      .finally(() => {
        if (token === generation) busy.set(false);
      });
    return () => {
      generation++;
    };
  });
  async function save(setting: ModelSetting, ops: object[]) {
    const current = data();
    if (busy() || !current?.settings.writable || !current.settings.namespaces.includes(setting))
      return;
    const token = generation;
    busy.set(true);
    error.set("");
    try {
      const updated = await rpc<ModelSetting>("settings/mutate", {
        ns: setting.ns,
        expectedRevision: setting.revision,
        ops,
      });
      if (token !== generation) return;
      if (updated?.ns !== setting.ns) throw Error(t("设置未保存", "Settings were not saved"));
      const namespaces = current.settings.namespaces.map((row) =>
        row === setting ? updated : row,
      );
      data.set({ ...current, settings: { ...current.settings, namespaces } });
    } catch (cause) {
      if (token === generation) error.set(String(cause));
    } finally {
      if (token === generation) busy.set(false);
    }
  }
  const disabled = () => busy() || !data()?.settings.writable || !!error();
  const failures = () =>
    data()
      ?.catalog.failures.map((item) => item.name)
      .join(", ");
  function description(setting: ModelSetting) {
    const text = ownerOf(setting.ns)?.auxiliaryModels?.[setting.ns];
    if (text) return t(text.zh, text.en);
    switch (setting.ns) {
      case "auxiliary-model":
        return t(
          "供选择默认辅助模型的任务使用。",
          "Used by tasks that follow the default auxiliary model.",
        );
      case "auxiliary-model-session-title":
        return t("根据首条消息生成新会话标题。", "Generates a chat title from the first message.");
      default:
        return t("选择执行此任务的模型。", "Choose the model for this task.");
    }
  }
  return (
    <If when={rows().length || busy() || error() || failures()}>
      <Card title={t("辅助模型", "Auxiliary models")} flush>
        <Each of={rows()} key={(row) => row.setting.ns}>
          {(row, index) => (
            <>
              <SettingsRow
                first={index() === 0}
                label={row().title}
                detail={description(row().setting)}
              >
                <ConversationSelector
                  settings
                  kind="model"
                  testID={"settings-" + row().setting.ns}
                  zh={store.settings().lang === "zh-CN"}
                  accessibilityLabel={row().title}
                  label={
                    row().choices.find((item) => item.value === row().model)?.title || row().title
                  }
                  options={row().choices.map((item) => ({
                    id: item.value,
                    label: item.modelName || item.title,
                    provider: item.route?.provider,
                    providerName: item.providerName,
                    modelId: item.route?.model,
                    keywords: item.route
                      ? [item.route.model, item.providerName || item.route.provider]
                      : [],
                    disabled: item.disabled,
                    rootChoice: !item.route,
                  }))}
                  value={row().model}
                  disabled={disabled()}
                  select={(value) => save(row().setting, row().changeModel(value))}
                />
              </SettingsRow>
              <If when={row().supportsEffort}>
                <SettingsRow
                  label={row().title + t("推理强度", " reasoning effort")}
                  detail={t(
                    "控制模型在此任务中投入的推理量。",
                    "Adjust how much reasoning the model uses for this task.",
                  )}
                >
                  <ConversationSelector
                    settings
                    kind="effort"
                    testID={"settings-" + row().setting.ns + "-effort"}
                    zh={store.settings().lang === "zh-CN"}
                    accessibilityLabel={row().title + t("推理强度", " reasoning effort")}
                    label={
                      row().levels.find((item) => item.value === row().effort)?.title ||
                      t("默认", "Default")
                    }
                    options={row().levels.map((item) => ({
                      id: item.value,
                      label: item.title,
                      disabled: item.disabled,
                    }))}
                    value={row().effort}
                    disabled={disabled()}
                    select={(value) => save(row().setting, row().changeEffort(value))}
                  />
                </SettingsRow>
              </If>
              <If when={row().notice}>
                <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
                  <If when={row().notice === "history"}>
                    <Note
                      text={t(
                        "此任务可能将对话历史发给其他提供方。",
                        "This task may send conversation history to another provider.",
                      )}
                    />
                  </If>
                  <If when={row().notice === "fullAccess"}>
                    <Note
                      text={t(
                        "该模型可以批准具有完全访问权限的工具调用。",
                        "This model can approve tool calls with full access.",
                      )}
                    />
                  </If>
                  <If when={row().notice === "sessionLog"}>
                    <Note
                      text={t(
                        "生成标题时，请求可能发给其他提供方。开启会话日志上传后，DeepSeek 还可能收到会话事件和环境信息。",
                        "Title requests can go to another provider. With session log upload on, DeepSeek may also receive session events and environment details.",
                      )}
                    />
                  </If>
                </View>
              </If>
            </>
          )}
        </Each>
        <If when={busy() || error() || failures() || (data() && !data()!.settings.writable)}>
          <View style={{ padding: 16, gap: 8 }}>
            <If when={busy()}>
              <Note
                text={
                  data()
                    ? t("正在保存…", "Saving…")
                    : t("正在加载辅助模型…", "Loading auxiliary models…")
                }
              />
            </If>
            <If when={data() && !data()!.settings.writable && rows().length}>
              <Note text={t("当前设置只读", "Settings are read-only")} />
            </If>
            <If when={error() || failures()}>
              <Note
                error
                text={
                  error() || t("部分提供方不可用", "Unavailable providers") + " · " + failures()
                }
              />
              <Button
                label={t("重新加载", "Reload")}
                disabled={busy()}
                variant="secondary"
                onPress={() => retry.update((value) => value + 1)}
              />
            </If>
          </View>
        </If>
      </Card>
    </If>
  );
}
