import { cleanup, signal, Text, View } from "nsh";
import { ConversationSelector } from "../../../../../client/app/ui/palette";
import { Note } from "../../../../../client/app/pages/layout";
import { Segmented } from "../../../../../client/components/gallery-ui/segmented";
import type { Engine } from "../../shared/creation";
import { Models, Thinking } from "../selectors/bot-selectors";
import { supportsRouting, WorkMode } from "../settings/work-mode";
import type { Routing } from "../../shared/api";
import { CliList } from "./create-agents";
import { agentAvatar } from "../../shared/creation";
import { engineOptions, type Preset, type Directory } from "../details/detail-presets";
import { label, reason, section, type CreationContext } from "./create-ui";

export const agentImage = (model: string) => agentAvatar(model.split("/")[0])?.image;

function Presets(
  p: CreationContext & { preset?: string | null; setPreset: (id: string | null) => void },
) {
  const { t } = p;
  const data = signal<Directory | null>(null),
    error = signal(""),
    pending = signal(false);
  let version = 0;
  cleanup(() => {
    version++;
  });
  async function load() {
    const ticket = ++version;
    pending.set(true);
    error.set("");
    try {
      const value = await p.api.call<Directory | Preset[]>("presets", {});
      if (ticket === version) data.set(Array.isArray(value) ? { presets: value } : value);
    } catch (e) {
      if (ticket === version) error.set(reason(e));
    } finally {
      if (ticket === version) pending.set(false);
    }
  }
  void load();
  const { presetState, presetRows } = engineOptions(t);
  const inheritedPreset = () =>
    presetState(
      p.team.prefs?.defaultBotPreset ?? undefined,
      data() ?? undefined,
      data()?.dsBotDefault,
    );
  const value = () => {
    const inherited = inheritedPreset();
    const usable = !inherited.pending && !inherited.missing && inherited.broken === undefined;
    return p.preset === undefined ? (usable ? inherited.id : null) : p.preset;
  };
  const rows = () => presetRows(value() ?? undefined, data() ?? undefined, data()?.dsBotDefault);
  const selected = () => rows().find((item) => item.id === value());
  const notice = () =>
    !value() &&
    (selected()?.error || data()?.dsBotDefault?.effective?.id !== data()?.dsBotDefault?.id)
      ? selected()?.description
      : "";
  return (
    <View style={{ gap: 6 }}>
      <Text style={label()}>{t("Agent 预设", "Agent preset")}</Text>
      <ConversationSelector
        kind="preset"
        testID="bot-create-preset"
        zh={t("zh", "en") === "zh"}
        label={selected()?.name ?? t("默认", "Default")}
        value={value() ?? ""}
        disabled={p.disabled}
        options={
          data()
            ? rows().map((a) => ({
                id: a.id ?? "",
                label: a.name,
                disabled: a.disabled,
                description: a.description,
              }))
            : []
        }
        select={(id) => p.setPreset(id || null)}
        loading={pending()}
        onOpen={() => {
          if (!pending()) void load();
        }}
        error={error()}
        retry={load}
        footer={() => (
          <If when={!!notice()}>
            <Note error={data()?.dsBotDefault?.effective?.usable === false} text={notice() ?? ""} />
          </If>
        )}
      />
    </View>
  );
}

export function EnginePicker(
  p: CreationContext & {
    local: boolean;
    mode: (v: boolean) => void;
    chosen: Engine;
    routing: Routing;
    updateRouting: (patch: Routing) => void;
    pick: (v: Engine) => void;
    preset?: string | null;
    setPreset: (id: string | null) => void;
  },
) {
  const { t } = p;
  const route = () => (p.local ? p.chosen.model.split("/")[0] : "");
  const select = (model: string) => {
    if (model !== p.chosen.model) p.pick({ model });
  };
  // create-bot.js: use the default immediately and warm the route's model catalog.
  // The model picker has its own retry if this optional background probe fails.
  let probe = 0;
  cleanup(() => {
    ++probe;
  });
  async function pickAgent(id: string) {
    const ticket = ++probe;
    select(id + "/default");
    try {
      await p.api.call("local-agent-models", { route: id });
    } catch {
      return;
    }
    if (ticket === probe && route() === id) p.refresh();
  }
  return (
    <View style={section()}>
      <Segmented
        fill
        options={[
          { value: "model", label: t("模型 API", "Model API") },
          { value: "local", label: t("本地 Agent", "Local agent") },
        ]}
        value={p.local ? "local" : "model"}
        onChange={(v) => {
          if (!p.disabled) p.mode(v === "local");
        }}
      />
      <If when={p.local}>
        <CliList {...p} route={route()} use={pickAgent} />
      </If>
      <If when={!p.local || !!p.chosen.model}>
        <View style={{ gap: 6 }}>
          <Text style={label()}>{t("模型", "Model")}</Text>
          <Models {...p} value={p.chosen.model} pick={select} engine={route()} />
          <Thinking
            {...p}
            model={p.chosen.model}
            value={p.chosen.effort ?? ""}
            pick={(v) => p.pick({ ...p.chosen, effort: v || null })}
          />
        </View>
      </If>
      <If when={!p.local}>
        <If when={supportsRouting(p.team)}>
          <WorkMode
            {...p}
            mode={p.routing.workMode ?? p.team.prefs?.defaultWorkMode}
            model={p.routing.workerModel}
            pickMode={(workMode) => p.updateRouting({ workMode })}
            pickModel={(workerModel) => p.updateRouting({ workerModel })}
          />
        </If>
        <Presets {...p} />
      </If>
    </View>
  );
}
