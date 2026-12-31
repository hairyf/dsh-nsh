// DS Bot e818174f1: native conversation selectors backed only by this team's catalogs.
import { cleanup, signal } from "nsh";
import {
  ConversationSelector,
  type ConversationSelectorProps,
} from "../../../../../client/app/ui/palette";
import type { Team, botApi } from "../../shared/api";
import type { Translate } from "../contracts";
import {
  type Agent,
  type Agents,
  localAgents,
  currentEffort,
  engineOfRef,
  modelOptions,
  effortOptions,
  permissionOptions,
} from "./selector-data";

type Context = {
  team: Team;
  api: ReturnType<typeof botApi>;
  t: Translate;
  refresh: () => void;
  disabled: boolean;
  value: string;
  pick: ConversationSelectorProps["select"];
};

// Keep the trigger mounted while the dialog loads. A late reply for another
// route, model or unmounted device must not supply the next picker’s options.
function catalog<T>(key: () => string, read: () => Promise<T>, loaded?: () => void) {
  const result = signal<{ key: string; data: T } | undefined>(undefined),
    busy = signal<string | null>(null),
    failure = signal<{ key: string; message: string } | undefined>(undefined);
  let version = 0;
  cleanup(() => {
    ++version;
  });
  async function reload() {
    const id = key();
    if (busy() === id) return;
    const ticket = ++version;
    busy.set(id);
    failure.set(undefined);
    try {
      const data = await read();
      if (ticket === version && key() === id) {
        result.set({ key: id, data });
        loaded?.();
      }
    } catch (e) {
      if (ticket === version && key() === id)
        failure.set({ key: id, message: e instanceof Error ? e.message : String(e) });
    } finally {
      if (ticket === version) busy.set(null);
    }
  }
  return {
    reload,
    data: () => (result()?.key === key() ? result()?.data : undefined),
    loading: () => busy() === key(),
    error: () => (failure()?.key === key() ? failure()?.message : undefined),
  };
}

export function Models(
  p: Omit<Context, "pick"> & {
    engine?: string;
    settings?: boolean;
    inherit?: boolean | string;
    testID?: string;
    allEngines?: boolean;
    pick: (ref: string, agent?: Agent) => ReturnType<ConversationSelectorProps["select"]>;
  },
) {
  const { t } = p;
  const route = () => p.engine || engineOfRef(p.value);
  const data = catalog(
    () => JSON.stringify([route(), p.team.modelsKey]),
    () => p.api.modelCatalog(route()),
    p.refresh,
  );
  const agents = catalog(
    () => String(!!p.allEngines),
    async () => localAgents(await p.api.call<Agents>("local-agents", {})),
  );
  function reload() {
    void data.reload();
    if (p.allEngines) void agents.reload();
  }
  const options = () =>
    modelOptions({ ...p.team, models: data.data() ?? p.team.models }, p, t, agents.data());
  const selected = () => options().find((option) => option.id === p.value)?.label || p.value;
  return (
    <ConversationSelector
      kind="model"
      settings={p.settings}
      testID={p.testID ?? "bot-model"}
      zh={t("zh", "en") === "zh"}
      label={selected() || (p.inherit ? t("跟随 DSH", "Use DSH default") : t("模型", "Model"))}
      value={p.value}
      options={options()}
      select={(ref) =>
        p.pick(
          ref,
          agents.data()?.find((agent) => agent.route === engineOfRef(ref)),
        )
      }
      disabled={p.disabled}
      loading={data.loading() || agents.loading()}
      error={data.error() || agents.error()}
      empty={t("暂无模型", "No models")}
      retry={reload}
      onOpen={reload}
    />
  );
}

export function Thinking(p: Context & { model: string; settings?: boolean }) {
  const { t } = p;
  const data = catalog(
    () => JSON.stringify([p.model, p.team.modelsKey]),
    () => p.api.efforts(p.model),
  );
  const cached = () => p.team.models?.find((m) => m.ref === p.model)?.reasoning;
  const levels = () => (data.data() === undefined ? cached() : data.data());
  const options = () => effortOptions(levels(), t);
  const value = () => currentEffort(levels(), p.value);
  const selected = () => options().find((option) => option.id === value())?.label || value();
  return (
    <ConversationSelector
      kind="effort"
      settings={p.settings}
      testID="bot-thinking"
      zh={t("zh", "en") === "zh"}
      label={selected() || t("默认", "Default")}
      value={value()}
      options={options()}
      select={p.pick}
      disabled={p.disabled}
      loading={data.loading()}
      error={data.error()}
      empty={
        p.model
          ? t("此模型无思考等级", "No thinking levels for this model")
          : t("请先选择模型", "Choose a model first")
      }
      retry={p.model ? data.reload : undefined}
      onOpen={() => {
        if (p.model && !levels()?.efforts?.length) void data.reload();
      }}
    />
  );
}

export function Permissions(p: Context & { room: boolean }) {
  const { t } = p;
  const data = catalog(
    () => String(p.team.revision),
    () => p.api.permissionCatalog(),
  );
  const permissions = () => (data.data() === undefined ? p.team.permissions : data.data());
  const value = () => p.value || (p.room ? "" : (permissions()?.defaultPreset ?? ""));
  const options = () => permissionOptions(permissions(), p.room, p.value, t);
  const selected = () => options().find((option) => option.id === value())?.label || value();
  return (
    <ConversationSelector
      kind="permission"
      testID="bot-permission"
      zh={t("zh", "en") === "zh"}
      label={
        selected() ||
        (p.room ? t("使用各成员的权限", "Use individual permissions") : t("权限", "Permissions"))
      }
      value={value()}
      options={options()}
      select={p.pick}
      disabled={p.disabled}
      loading={data.loading()}
      error={data.error()}
      empty={t("暂无可用权限", "No permission presets")}
      retry={data.reload}
      onOpen={() => {
        if (!permissions()?.options?.length) void data.reload();
      }}
    />
  );
}
