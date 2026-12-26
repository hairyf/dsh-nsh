/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/agents.tsx */
import { Image, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshAgentModel,
  getApiSupermeshAgentModelCatalog,
  getApiSupermeshAgentPreset,
  patchApiSupermeshAgentModel,
  patchApiSupermeshAgentPreset,
} from "../../../apis";
import type {
  GetApiSupermeshAgentModelCatalogResponse,
  PatchApiSupermeshAgentModelBody,
} from "../../../apis/index.type";
import { AgentIcon, GitForkIcon, type IconProps, Layers2Icon, ReceptionIcon } from "../../../components/icons";
import { InlineChoiceMenu } from "../../../components/inline-choice-menu";
import {
  Button,
  colors,
  ModelSelect,
  type ModelSelectionValue,
  smColor,
  Tag,
} from "../../../components/primitives";
import { StickySaveBar } from "../../../components/sticky-save-bar";
import { keys } from "../../../config/query-keys";
import { useTranslation } from "../../../hooks/use-translation";
import type { DshSupermeshKey } from "../../../locale";
import {
  type AgentSettingsDraft,
  type RoleModelEntry,
  type RoleName,
  type RoleOverrideMode,
  roleOverrideModeOf,
  sameAgentSettings,
  sameRoleModel,
} from "../model";
import { PresetSelect } from "./preset-select";

const SVG_OBSERVER = `data:image/svg+xml,${encodeURIComponent(
  "<svg width=\"16\" height=\"16\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#000000\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\" /><circle cx=\"12\" cy=\"12\" r=\"3\" /></svg>",
)}`;

function ObserverIcon(props: IconProps) {
  const w = () => props.width ?? props.size ?? 16;
  const h = () => props.height ?? props.size ?? 16;
  return (
    <Image
      src={SVG_OBSERVER}
      style={{ width: w(), height: h(), tintColor: props.tintColor ?? props.color ?? colors.muted, pointerEvents: "none" }}
    />
  );
}

const ROLES: readonly {
  role: RoleName;
  label: DshSupermeshKey;
  description: DshSupermeshKey;
  icon: (props: IconProps) => any;
}[] = [
  { role: "reception", label: "settingAgentsReception", description: "settingAgentsReceptionDesc", icon: ReceptionIcon },
  { role: "orchestrator", label: "settingAgentsOrchestrator", description: "settingAgentsOrchestratorDesc", icon: GitForkIcon },
  { role: "manager", label: "settingAgentsManager", description: "settingAgentsManagerDesc", icon: Layers2Icon },
  { role: "worker", label: "settingAgentsWorker", description: "settingAgentsWorkerDesc", icon: AgentIcon },
  { role: "observer", label: "settingAgentsObserver", description: "settingAgentsObserverDesc", icon: ObserverIcon },
];

function hasReasoningEfforts(catalog: GetApiSupermeshAgentModelCatalogResponse, provider: string, modelId: string): boolean {
  const model = catalog.groups.find(group => group.id === provider)?.models.find(item => item.id === modelId);
  return Boolean(model?.reasoning?.efforts?.length);
}

function effortsForModel(catalog: GetApiSupermeshAgentModelCatalogResponse, target: RoleModelEntry): { id: string; label: string }[] {
  if (!target?.provider || !target.model) return [];
  const model = catalog.groups.find(group => group.id === target.provider)?.models.find(item => item.id === target.model);
  return (model?.reasoning?.efforts ?? []).map(effort => ({ id: effort.id, label: effort.name || effort.id }));
}

function formatModelLabel(entry: RoleModelEntry): string {
  if (!entry?.provider || !entry.model) return "—";
  return `${entry.provider} / ${entry.model}${entry.reasoningEffort ? ` · ${entry.reasoningEffort}` : ""}`;
}

export function Agents(props: { onNotice: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();

  const models = createQuery(() => ({ queryKey: keys.agentModel, queryFn: () => getApiSupermeshAgentModel() }));
  const catalog = createQuery(() => ({ queryKey: keys.agentModelCatalog, queryFn: () => getApiSupermeshAgentModelCatalog() }));
  const presets = createQuery(() => ({ queryKey: keys.agentPreset, queryFn: () => getApiSupermeshAgentPreset() }));

  const edits = signal<Partial<Record<RoleName | "default", RoleModelEntry>>>({});
  const presetEdit = signal<string | null | undefined>(undefined);
  const failed = signal<RoleName | "default" | "preset" | null>(null);

  const baseline = (): AgentSettingsDraft | null =>
    models.data && presets.data
      ? {
          defaultModel: models.data.defaultModel,
          models: models.data.models,
          workerPreset: presets.data.selected,
        }
      : null;

  const draft = (): AgentSettingsDraft | null => {
    const base = baseline();
    if (!base) return null;
    const { default: defaultEdit, ...modelEdits } = edits();
    return {
      defaultModel: defaultEdit === undefined ? base.defaultModel : defaultEdit,
      models: { ...base.models, ...modelEdits },
      workerPreset: presetEdit() === undefined ? base.workerPreset : presetEdit()!,
    };
  };

  const save = createMutation(() => ({
    mutationFn: async ({ updates, preset }: { updates: PatchApiSupermeshAgentModelBody[]; preset?: string | null }) => {
      let target: RoleName | "default" | "preset" = "preset";
      try {
        for (const update of updates) {
          target = update.role;
          await patchApiSupermeshAgentModel(update);
        }
        if (preset !== undefined) {
          target = "preset";
          await patchApiSupermeshAgentPreset({ preset });
        }
      } catch (error) {
        failed.set(target);
        throw error;
      }
    },
    onSettled: (_d, _e, { updates, preset }) => Promise.all([
      client.invalidateQueries({ queryKey: keys.setting }),
      updates.length > 0 ? client.invalidateQueries({ queryKey: keys.agentModel, exact: true }) : undefined,
      preset !== undefined ? client.invalidateQueries({ queryKey: keys.agentPreset }) : undefined,
    ]),
  }));

  const pending = () => save.isPending;
  const dirty = () => {
    const d = draft();
    const b = baseline();
    return d !== null && b !== null && !sameAgentSettings(d, b);
  };

  const changeRoleEntry = (role: RoleName | "default", next: RoleModelEntry) => {
    const b = baseline();
    if (!b) return;
    const original = role === "default" ? b.defaultModel : b.models[role];
    const updated = { ...edits(), [role]: next };
    if (sameRoleModel(next, original)) delete updated[role];
    edits.set(updated);
    failed.set(null);
  };

  const changePreset = (preset: string | null) => {
    presetEdit.set(preset === baseline()?.workerPreset ? undefined : preset);
    failed.set(null);
  };

  const discard = () => {
    edits.set({});
    presetEdit.set(undefined);
    failed.set(null);
  };

  const submit = () => {
    const d = draft();
    const b = baseline();
    if (!d || !b || !dirty() || pending()) return;
    failed.set(null);
    const updates: PatchApiSupermeshAgentModelBody[] = [];
    for (const role of ["default", ...ROLES.map(item => item.role)] as const) {
      const entry = role === "default" ? d.defaultModel : d.models[role];
      if (sameRoleModel(entry, role === "default" ? b.defaultModel : b.models[role])) continue;
      updates.push({
        role,
        provider: entry?.provider ?? "",
        model: entry?.model ?? "",
        ...(entry?.reasoningEffort ? { reasoningEffort: entry.reasoningEffort } : {}),
      });
    }
    save.mutate(
      { updates, preset: d.workerPreset !== b.workerPreset ? d.workerPreset : undefined },
      {
        onSuccess: () => {
          discard();
          props.onNotice();
        },
      },
    );
  };

  const loadError = () =>
    (!models.data ? models.error : null) ?? (!catalog.data ? catalog.error : null) ?? (!presets.data ? presets.error : null);
  const ready = () => Boolean(draft() && baseline() && models.data && catalog.data && presets.data);

  const oneShotSelectHandler = (
    catalogue: GetApiSupermeshAgentModelCatalogResponse,
    prev: ModelSelectionValue | null,
    next: ModelSelectionValue,
    apply: (selection: ModelSelectionValue) => void,
  ): Promise<boolean> => {
    apply(next);
    const modelChanged = !prev || prev.provider !== next.provider || prev.model !== next.model;
    if (modelChanged && hasReasoningEfforts(catalogue, next.provider, next.model)) {
      return Promise.resolve(false);
    }
    return Promise.resolve(true);
  };

  const modeOptions = (): { id: RoleOverrideMode; label: string }[] => [
    { id: "follow", label: t("settingAgentsModeFollow") },
    { id: "effort", label: t("settingAgentsModeEffort") },
    { id: "custom", label: t("settingAgentsModeCustom") },
  ];

  return (
    <If when={ready()} else={
      <If when={!!loadError()} else={
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("settingAgentsLoading")}</Text>
      }>
        <Text style={{ fontSize: 12, color: smColor("red") }}>
          {t("settingAgentsCatalogError", { error: loadError()!.message })}
        </Text>
      </If>
    }>
      {() => {
        const catalogue = () => catalog.data!;
        const activeDefault = () => draft()!.defaultModel ?? models.data!.resolvedDefault;
        const effortOptions = () => [
          { id: "off", label: t("settingAgentsEffortOff") },
          ...effortsForModel(catalogue(), activeDefault()).filter(item => item.id.toLowerCase() !== "off"),
        ];

        return (
          <View style={{ gap: 16 }}>
            <View style={{
              overflow: "hidden",
              borderRadius: 16,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            }}>
              <View style={{ paddingHorizontal: 20, paddingVertical: 12, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("settingAgents")}</Text>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("settingAgentsHelp")}</Text>
                <If when={catalogue().groups.length === 0}>
                  <Text style={{ fontSize: 11, lineHeight: 18, color: colors.faint }}>{t("settingAgentsEmpty")}</Text>
                </If>
              </View>

              <View style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                borderTopWidth: 1,
                borderTopColor: colors.line,
                backgroundColor: colors.well,
                paddingHorizontal: 20,
                paddingVertical: 14,
              }}>
                <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                      {t("settingAgentsDefaultTitle")}
                    </Text>
                    <If when={!!draft()!.defaultModel} else={
                      <Tag tone="quiet">
                        {t(models.data!.defaultSource === "auto_deepseek_flash" ? "settingAgentsDefaultAutoFlash" : "settingAgentsDefaultDsh")}
                      </Tag>
                    }>
                      <Tag tone="info">{t("settingAgentsDefaultCustom")}</Tag>
                    </If>
                  </View>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingAgentsDefaultDesc")}</Text>
                  <If when={failed() === "default"}>
                    <Text style={{ fontSize: 12, color: smColor("red") }}>{t("settingAgentsFailed")}</Text>
                  </If>
                </View>

                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  <If when={!!draft()!.defaultModel}>
                    <Button
                      size="small"
                      variant="ghost"
                      disabled={pending()}
                      label={t("settingAgentsDefaultReset")}
                      onPress={() => changeRoleEntry("default", null)}
                    />
                  </If>
                  <ModelSelect
                    variant="secondary"
                    catalog={catalogue()}
                    value={activeDefault()}
                    pending={null}
                    disabled={pending()}
                    loading={catalog.isFetching}
                    error={catalog.error?.message ?? null}
                    reasoningSlider={{ closeOnCommit: false }}
                    onReload={() => { void catalog.refetch(); }}
                    onChange={selection => oneShotSelectHandler(catalogue(), activeDefault(), selection, next => changeRoleEntry("default", next))}
                  />
                </View>
              </View>

              <Each of={[...ROLES]} key={r => r.role}>
                {spec => {
                  const IconComp = spec().icon;
                  const role = () => spec().role;
                  const entry = () => draft()!.models[role()];
                  const mode = () => roleOverrideModeOf(entry());
                  const currentEffort = () => entry()?.reasoningEffort ?? "off";
                  const previewEntry = (): RoleModelEntry => {
                    const m = mode();
                    if (m === "custom") return entry();
                    if (m === "effort") {
                      const def = activeDefault();
                      return def ? { ...def, reasoningEffort: currentEffort() } : null;
                    }
                    return activeDefault();
                  };

                  const handleModeChange = (nextMode: RoleOverrideMode) => {
                    if (nextMode === "follow") {
                      changeRoleEntry(role(), null);
                    } else if (nextMode === "effort") {
                      changeRoleEntry(role(), { provider: "", model: "", reasoningEffort: entry()?.reasoningEffort ?? "off" });
                    } else {
                      const def = activeDefault();
                      const catDef = catalogue().default;
                      const seed = def
                        ? { ...def }
                        : (catDef?.provider && catDef?.model ? { provider: catDef.provider, model: catDef.model } : null);
                      changeRoleEntry(role(), seed);
                    }
                  };

                  return (
                    <View style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      borderTopWidth: 1,
                      borderTopColor: colors.line,
                      paddingHorizontal: 20,
                      paddingVertical: 14,
                    }}>
                      <View style={{ flex: 1, minWidth: 220, flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
                        <View style={{
                          marginTop: 2,
                          width: 24,
                          height: 24,
                          borderRadius: 6,
                          backgroundColor: colors.well,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}>
                          <IconComp width={14} height={14} tintColor={colors.muted} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                              {t(spec().label)}
                            </Text>
                            <Text style={{ fontSize: 11, color: colors.faint }}>
                              {t("settingAgentsEffectivePreview", { model: formatModelLabel(previewEntry()) })}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t(spec().description)}</Text>
                          <If when={failed() === role()}>
                            <Text style={{ fontSize: 12, color: smColor("red") }}>{t("settingAgentsFailed")}</Text>
                          </If>
                          <If when={role() === "worker" && failed() === "preset"}>
                            <Text style={{ fontSize: 12, color: smColor("red") }}>{t("settingWorkerPresetFailed")}</Text>
                          </If>
                        </View>
                      </View>

                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, flexShrink: 0 }}>
                        <If when={role() === "worker"}>
                          <PresetSelect
                            catalog={presets.data!}
                            value={draft()!.workerPreset}
                            pending={pending()}
                            onSelect={(preset) => {
                              changePreset(preset);
                              return Promise.resolve();
                            }}
                          />
                        </If>
                        <InlineChoiceMenu
                          label={t(spec().label)}
                          value={mode()}
                          options={modeOptions()}
                          disabled={pending()}
                          onChange={next => handleModeChange(next)}
                        />
                        <If when={mode() === "effort"}>
                          <InlineChoiceMenu
                            label={`${t(spec().label)} effort`}
                            value={currentEffort()}
                            options={effortOptions()}
                            disabled={pending()}
                            onChange={effort => changeRoleEntry(role(), { provider: "", model: "", reasoningEffort: effort })}
                          />
                        </If>
                        <If when={mode() === "custom"}>
                          <ModelSelect
                            variant="secondary"
                            catalog={catalogue()}
                            value={entry()}
                            pending={null}
                            disabled={pending()}
                            loading={catalog.isFetching}
                            error={catalog.error?.message ?? null}
                            reasoningSlider={{ closeOnCommit: false }}
                            onReload={() => { void catalog.refetch(); }}
                            onChange={selection => oneShotSelectHandler(catalogue(), entry(), selection, sel => changeRoleEntry(role(), sel))}
                          />
                        </If>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>

            <StickySaveBar
              dirty={dirty()}
              pending={pending()}
              onDiscard={discard}
              onSave={submit}
            />
          </View>
        );
      }}
    </If>
  );
}
