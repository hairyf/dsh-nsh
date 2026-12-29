import { computed, effect, linkedSignal, signal, View } from "nsh";
import { Button } from "../../../components/gallery-ui/index";
import {
  auxiliaryRows,
  type AuxiliaryCatalog,
  type AuxiliarySettings,
  type ModelSetting,
} from "../../../shared/auxiliary-models";
import { Note, translator, type PageProps } from "../../pages/layout";
import { Choice } from "./controls";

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
  const rows = computed(() => {
    const current = data();
    return current
      ? auxiliaryRows(current.catalog, current.settings, store.settings().lang === "zh-CN")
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
        const namespaces = settings.namespaces.filter((row) =>
          row.ns.startsWith("auxiliary-model"),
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
  return (
    <>
      <Each of={rows()}>
        {(row) => (
          <View style={{ gap: 6 }}>
            <Note text={row().title} />
            <Choice
              label={row().title}
              items={row().choices}
              value={row().model}
              disabled={disabled()}
              change={(value) => save(row().setting, row().changeModel(value))}
            />
            <If when={row().levels.length > 1}>
              <Choice
                label={row().title + t("推理强度", " reasoning effort")}
                items={row().levels}
                value={row().effort}
                disabled={disabled()}
                change={(value) => save(row().setting, row().changeEffort(value))}
              />
            </If>
            <If when={row().notice === "history"}>
              <Note
                text={t(
                  "时间线可能将对话历史发给其他提供方。",
                  "Timeline may send conversation history to another provider.",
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
        )}
      </Each>
      <If when={busy()}>
        <Note
          text={
            data() ? t("正在保存…", "Saving…") : t("正在加载辅助模型…", "Loading auxiliary models…")
          }
        />
      </If>
      <If when={data() && !data()!.settings.writable && rows().length}>
        <Note text={t("当前设置只读", "Settings are read-only")} />
      </If>
      <If when={error() || failures()}>
        <Note
          error
          text={error() || t("部分提供方不可用", "Unavailable providers") + " · " + failures()}
        />
        <Button
          label={t("重新加载", "Reload")}
          disabled={busy()}
          variant="secondary"
          onPress={() => retry.update((value) => value + 1)}
        />
      </If>
    </>
  );
}
