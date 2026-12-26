/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/page.tsx */
import { effect, signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import { getApiSupermeshSetting, patchApiSupermeshSetting } from "../../apis";
import type { PatchApiSupermeshSettingBody } from "../../apis/index.type";
import { AgentIcon, GitBranchIcon } from "../../components/icons";
import { alpha, colors, Icon, Press, smColor } from "../../components/primitives";
import { PluginContext } from "../../config/context";
import { keys } from "../../config/query-keys";
import { useDshContext } from "../../hooks/use-dsh-context";
import { useActions } from "../../hooks/use-store";
import { useTranslation } from "../../hooks/use-translation";
import type { DshSupermeshKey } from "../../locale";
import { administratorSignature, GROUPS, LIMITS, type RuntimeSettings, type Section } from "../../store/setting";
import type { InferredMode } from "../../types/admission";
import { Project } from "../project/page";
import { Agents } from "./components/agents";
import { General } from "./components/general";
import { MainAgents } from "./components/main-agents";
import { Runtime } from "./components/runtime";

export type SettingNotice = "saved" | "refreshed";
type EditableSection = "general" | "runtime";

function toRuntime(value: {
  administrators: string[];
  inferred: InferredMode;
  publicBaseUrl?: string | null;
  maxWorkers: number;
  humanReservedSlots: number;
  backgroundLimitMinutes: number;
  autoMerge: boolean;
  autoMergeMaxLines: number;
  uiVideoDemo: boolean;
  autoArchiveWorkers: boolean;
  deliveryMaxAttempts: number;
  deliveryRetryCeilingSeconds: number;
  memoryLimits?: { maxTotalChars: number; maxEntries: number; maxEntryChars: number };
}): RuntimeSettings {
  const {
    administrators,
    inferred,
    publicBaseUrl,
    maxWorkers,
    humanReservedSlots,
    backgroundLimitMinutes,
    autoMerge,
    autoMergeMaxLines,
    uiVideoDemo,
    autoArchiveWorkers,
    deliveryMaxAttempts,
    deliveryRetryCeilingSeconds,
    memoryLimits,
  } = value;
  return {
    administrators,
    inferred,
    publicBaseUrl: publicBaseUrl ?? "",
    maxWorkers,
    humanReservedSlots,
    backgroundLimitMinutes,
    autoMerge,
    autoMergeMaxLines,
    uiVideoDemo,
    autoArchiveWorkers,
    deliveryMaxAttempts,
    deliveryRetryCeilingSeconds,
    memoryMaxTotalChars: memoryLimits?.maxTotalChars ?? 8000,
    memoryMaxEntries: memoryLimits?.maxEntries ?? 40,
    memoryMaxEntryChars: memoryLimits?.maxEntryChars ?? 500,
  };
}

function numbersValid(value: RuntimeSettings): boolean {
  return Object.entries(LIMITS).every(([key, limits]) => {
    const current = value[key as keyof typeof LIMITS];
    return Number.isInteger(current) && current >= limits.min && current <= limits.max;
  });
}

const SECTIONS: readonly { value: Section; label: DshSupermeshKey }[] = [
  { value: "general", label: "settingGeneral" },
  { value: "mainAgents", label: "settingMainAgents" },
  { value: "projects", label: "settingProjects" },
  { value: "agents", label: "settingAgents" },
  { value: "runtime", label: "settingRuntime" },
];

function SectionIcon(props: { section: Section; tint: string }) {
  switch (props.section) {
    case "general": return <Icon name="system" size={16} tint={props.tint} />;
    case "mainAgents": return <Icon name="chat-plus" size={16} tint={props.tint} />;
    case "projects": return <GitBranchIcon width={16} height={16} tintColor={props.tint} />;
    case "agents": return <AgentIcon width={16} height={16} tintColor={props.tint} />;
    case "runtime": return <Icon name="sliders" size={16} tint={props.tint} />;
  }
}

export function Setting() {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const selectStore = PluginContext().useStore;
  const activeSection = () => selectStore(state => state.setting.section);
  const { setSettingSection } = useActions();
  const setting = createQuery(() => ({ queryKey: keys.setting, queryFn: () => getApiSupermeshSetting() }));
  const client = useQueryClient();

  const saveSetting = createMutation(() => ({
    mutationFn: (input: PatchApiSupermeshSettingBody) => patchApiSupermeshSetting(input),
    onSettled: (_d, _e, input) => Promise.all([
      client.invalidateQueries({ queryKey: keys.setting }),
      input.memoryLimits ? client.invalidateQueries({ queryKey: keys.mainAgent }) : undefined,
      (input.maxWorkers !== undefined || input.humanReservedSlots !== undefined || input.publicBaseUrl !== undefined)
        ? client.invalidateQueries({ queryKey: keys.ticket })
        : undefined,
    ]),
  }));

  const changes = signal<Partial<Record<EditableSection, Partial<RuntimeSettings>>>>({});
  const notice = signal<SettingNotice | null>(null);
  const failed = signal<EditableSection | null>(null);

  const baseline = () => setting.data ? toRuntime(setting.data) : null;
  const draft = (): RuntimeSettings | null => {
    const base = baseline();
    if (!base) return null;
    const c = changes();
    return { ...base, ...c.general, ...c.runtime };
  };

  effect(() => {
    void activeSection();
    notice.set(null);
    failed.set(null);
  });

  const change = (patch: Partial<RuntimeSettings>) => {
    const base = baseline();
    const curDraft = draft();
    const sec = activeSection();
    if (!base || !curDraft || (sec !== "general" && sec !== "runtime")) return;
    const current = changes();
    const next: Partial<RuntimeSettings> = { ...current[sec], ...patch };
    if (patch.autoMerge === false && !numbersValid({ ...curDraft, ...patch, autoMergeMaxLines: curDraft.autoMergeMaxLines })) {
      delete next.autoMergeMaxLines;
    }
    if (next.administrators && administratorSignature(next.administrators) === administratorSignature(base.administrators)) {
      delete next.administrators;
    }
    for (const key of Object.keys(next) as (keyof RuntimeSettings)[]) {
      if (next[key] === base[key]) delete next[key];
    }
    changes.set({ ...current, [sec]: next });
    notice.set(null);
    failed.set(null);
  };

  const discard = (section: EditableSection) => {
    changes.set({ ...changes(), [section]: undefined });
    notice.set(null);
    failed.set(null);
  };

  const save = async (patch: PatchApiSupermeshSettingBody, section: EditableSection) => {
    notice.set(null);
    failed.set(null);
    try {
      await saveSetting.mutateAsync(patch);
      discard(section);
      notice.set("saved");
    } catch {
      failed.set(section);
    }
  };

  const generalDirty = () => {
    const d = draft();
    const b = baseline();
    return d !== null && b !== null && (
      administratorSignature(d.administrators) !== administratorSignature(b.administrators)
      || d.inferred !== b.inferred
      || d.publicBaseUrl.trim() !== b.publicBaseUrl.trim()
      || d.autoArchiveWorkers !== b.autoArchiveWorkers
    );
  };

  const runtimeDirty = () => {
    const d = draft();
    const b = baseline();
    return d !== null && b !== null && GROUPS.runtime.some(key => d[key] !== b[key]);
  };

  const isDirty = (sec: Section): boolean => {
    if (sec === "general") return generalDirty();
    if (sec === "runtime") return runtimeDirty();
    return false;
  };

  const notices = { saved: "settingSaved", refreshed: "settingRefreshed" } as const;
  const compact = () => typeof ctx.compact === "function" ? ctx.compact() : false;

  return (
    <View style={{ minWidth: 0, gap: 20, paddingBottom: 40 }} accessibilityLabel={t("tabSettings")}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 16, fontWeight: "500", color: colors.text }}>{t("tabSettings")}</Text>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors.muted }}>{t("settingDescription")}</Text>
      </View>

      <View style={{
        minWidth: 0,
        flexDirection: compact() ? "column" : "row",
        alignItems: "stretch",
        gap: 20,
      }}>
        <View style={{
          width: compact() ? "100%" : 172,
          flexShrink: 0,
          alignSelf: compact() ? "stretch" : "flex-start",
          flexDirection: compact() ? "row" : "column",
          flexWrap: compact() ? "wrap" : "nowrap",
          gap: 4,
          borderRadius: compact() ? 12 : 0,
          backgroundColor: compact() ? colors.well : "transparent",
          padding: compact() ? 4 : 0,
        }}>
          <Each of={[...SECTIONS]} key={s => s.value}>
            {section => {
              const active = () => activeSection() === section().value;
              return (
                <Press
                  accessibilityState={{ selected: active() }}
                  onPress={() => setSettingSection(section().value)}
                  hoverStyle={{ backgroundColor: alpha(colors.text, 0.05) }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    borderRadius: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    backgroundColor: active() ? colors.well : "transparent",
                  }}
                >
                  <SectionIcon section={section().value} tint={active() ? colors.text : colors.muted} />
                  <Text style={{
                    fontSize: 13,
                    lineHeight: 20,
                    fontWeight: active() ? "500" : "400",
                    color: active() ? colors.text : colors.muted,
                    numberOfLines: 1,
                    flexShrink: 1,
                  }}>
                    {t(section().label)}
                  </Text>
                  <If when={isDirty(section().value)}>
                    <View style={{
                      marginLeft: "auto",
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: smColor("blue"),
                    }} />
                  </If>
                </Press>
              );
            }}
          </Each>
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: 12 }}>
          <If when={activeSection() === "agents"}>
            <Agents onNotice={() => notice.set("saved")} />
          </If>
          <If when={activeSection() === "mainAgents"}>
            <MainAgents onNotice={() => notice.set("saved")} />
          </If>
          <If when={activeSection() === "projects"}>
            <Project />
          </If>
          <If when={activeSection() === "general" || activeSection() === "runtime"}>
            <If when={!setting.error} else={
              <Text style={{ fontSize: 12, lineHeight: 20, color: smColor("red") }}>
                {setting.error!.message || t("settingSaveFailed")}
              </Text>
            }>
              <If when={!!draft() && !!baseline()} else={
                <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("commonLoading")}</Text>
              }>
                <If when={activeSection() === "general"}>
                  <General
                    value={draft()!}
                    baseline={baseline()!}
                    pending={saveSetting.isPending}
                    failed={failed() === "general"}
                    onChange={change}
                    onDiscard={() => discard("general")}
                    onSave={patch => save(patch, "general")}
                  />
                </If>
                <If when={activeSection() === "runtime"}>
                  <Runtime
                    value={draft()!}
                    baseline={baseline()!}
                    pending={saveSetting.isPending}
                    failed={failed() === "runtime"}
                    onChange={change}
                    onDiscard={() => discard("runtime")}
                    onSave={patch => save(patch, "runtime")}
                  />
                </If>
              </If>
            </If>
          </If>

          <If when={!!notice() && !failed()}>
            <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t(notices[notice()!])}</Text>
          </If>
        </View>
      </View>
    </View>
  );
}
