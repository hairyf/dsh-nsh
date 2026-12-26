/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/runtime.tsx */
import { signal, Text, View } from "nsh";
import type { PatchApiSupermeshSettingBody } from "../../../apis/index.type";
import {
  alpha,
  Button,
  colors,
  Icon,
  Press,
  SmSwitch,
  UnitNumberInput,
} from "../../../components/primitives";
import { StickySaveBar } from "../../../components/sticky-save-bar";
import { useTranslation } from "../../../hooks/use-translation";
import type { DshSupermeshKey } from "../../../locale";
import {
  GROUPS,
  LIMITS,
  RECOMMENDED_RUNTIME_DEFAULTS,
  type RuntimeSettings,
  validSettings,
} from "../../../store/setting";

interface NumericFieldSpec {
  key: keyof typeof LIMITS;
  label: DshSupermeshKey;
  help: DshSupermeshKey;
  unit: DshSupermeshKey;
}

const EXECUTION_FIELDS: readonly NumericFieldSpec[] = [
  { key: "maxWorkers", label: "settingMaxWorkers", help: "settingMaxWorkersHelp", unit: "settingWorkersUnit" },
  { key: "humanReservedSlots", label: "settingHumanReservedSlots", help: "settingHumanReservedSlotsHelp", unit: "settingWorkersUnit" },
  { key: "backgroundLimitMinutes", label: "settingBackgroundLimit", help: "settingBackgroundLimitHelp", unit: "settingMinutesUnit" },
];

const AUTO_MERGE_LINES_FIELD: NumericFieldSpec = {
  key: "autoMergeMaxLines",
  label: "settingAutoMergeLines",
  help: "settingAutoMergeLinesHelp",
  unit: "settingLinesUnit",
};

const DELIVERY_FIELDS: readonly NumericFieldSpec[] = [
  { key: "deliveryMaxAttempts", label: "settingDeliveryAttempts", help: "settingDeliveryAttemptsHelp", unit: "settingAttemptsUnit" },
  { key: "deliveryRetryCeilingSeconds", label: "settingRetryCeiling", help: "settingRetryCeilingHelp", unit: "settingSecondsUnit" },
];

const MEMORY_LIMIT_FIELDS: readonly NumericFieldSpec[] = [
  { key: "memoryMaxTotalChars", label: "settingMemoryMaxTotalChars", help: "settingMemoryMaxTotalCharsHelp", unit: "settingCharsUnit" },
  { key: "memoryMaxEntries", label: "settingMemoryMaxEntries", help: "settingMemoryMaxEntriesHelp", unit: "settingItemsUnit" },
  { key: "memoryMaxEntryChars", label: "settingMemoryMaxEntryChars", help: "settingMemoryMaxEntryCharsHelp", unit: "settingCharsUnit" },
];

function NumericFieldRow(props: {
  field: NumericFieldSpec;
  value: number;
  disabled: boolean;
  isFirst?: boolean;
  onChange: (next: number) => void;
}) {
  const { t } = useTranslation();
  const limits = () => LIMITS[props.field.key];
  return (
    <View style={{
      borderTopWidth: props.isFirst ? 0 : 1,
      borderTopColor: colors.line,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 16,
      paddingTop: props.isFirst ? 0 : 12,
      paddingBottom: 12,
    }}>
      <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t(props.field.label)}</Text>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t(props.field.help)}</Text>
      </View>
      <UnitNumberInput
        value={props.value}
        unit={t(props.field.unit)}
        min={limits().min}
        max={limits().max}
        disabled={props.disabled}
        accessibilityLabel={t(props.field.label)}
        onChange={props.onChange}
      />
    </View>
  );
}

export function Runtime(props: {
  value: RuntimeSettings;
  baseline: RuntimeSettings;
  pending: boolean;
  failed: boolean;
  onChange: (patch: Partial<RuntimeSettings>) => void;
  onDiscard: () => void;
  onSave: (patch: PatchApiSupermeshSettingBody) => Promise<void>;
}) {
  const { t } = useTranslation();
  const deliveryOpen = signal(false);

  const dirty = () => GROUPS.runtime.some(key => props.value[key] !== props.baseline[key]);
  const valid = () => {
    const candidate: RuntimeSettings = {
      ...props.baseline,
      ...Object.fromEntries(GROUPS.runtime.map(key => [key, props.value[key]])),
      administrators: props.value.administrators,
      autoArchiveWorkers: props.value.autoArchiveWorkers,
    };
    return validSettings(candidate);
  };
  const isAtRecommended = () => GROUPS.runtime.every(key => props.value[key] === RECOMMENDED_RUNTIME_DEFAULTS[key]);

  const submit = () => {
    if (!valid() || !dirty() || props.pending) return;
    void props.onSave({
      maxWorkers: props.value.maxWorkers,
      humanReservedSlots: props.value.humanReservedSlots,
      backgroundLimitMinutes: props.value.backgroundLimitMinutes,
      autoMerge: props.value.autoMerge,
      autoMergeMaxLines: props.value.autoMergeMaxLines,
      uiVideoDemo: props.value.uiVideoDemo,
      deliveryMaxAttempts: props.value.deliveryMaxAttempts,
      deliveryRetryCeilingSeconds: props.value.deliveryRetryCeilingSeconds,
      memoryLimits: {
        maxTotalChars: props.value.memoryMaxTotalChars,
        maxEntries: props.value.memoryMaxEntries,
        maxEntryChars: props.value.memoryMaxEntryChars,
      },
    });
  };

  return (
    <View style={{ gap: 16 }}>
      <View style={{
        overflow: "hidden",
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}>
        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingHorizontal: 20,
          paddingVertical: 12,
        }}>
          <View style={{ flex: 1, minWidth: 180, gap: 4 }}>
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("settingRuntime")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("settingRuntimeDescription")}</Text>
          </View>
          <Button
            size="small"
            variant="ghost"
            disabled={props.pending || isAtRecommended()}
            label={t("settingResetRecommended")}
            onPress={() => props.onChange({ ...RECOMMENDED_RUNTIME_DEFAULTS })}
          />
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.faint, marginBottom: 12 }}>
            {t("settingRuntimeSectionExecution")}
          </Text>
          <Each of={[...EXECUTION_FIELDS]} key={f => f.key}>
            {(field, idx) => (
              <NumericFieldRow
                field={field()}
                value={props.value[field().key]}
                disabled={props.pending}
                isFirst={idx() === 0}
                onChange={next => props.onChange({ [field().key]: next })}
              />
            )}
          </Each>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16, gap: 12 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.faint }}>
            {t("settingRuntimeSectionAutoMerge")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t("settingAutoMerge")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingAutoMergeHelp")}</Text>
            </View>
            <SmSwitch
              disabled={props.pending}
              checked={props.value.autoMerge}
              label={t("settingAutoMerge")}
              onChange={autoMerge => props.onChange({ autoMerge })}
            />
          </View>
          <If when={props.value.autoMerge}>
            <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 }}>
              <NumericFieldRow
                field={AUTO_MERGE_LINES_FIELD}
                value={props.value.autoMergeMaxLines}
                disabled={props.pending}
                isFirst={true}
                onChange={next => props.onChange({ autoMergeMaxLines: next })}
              />
            </View>
          </If>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16, gap: 12 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.faint }}>
            {t("settingRuntimeSectionUiVideoDemo")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t("settingUiVideoDemo")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingUiVideoDemoHelp")}</Text>
            </View>
            <SmSwitch
              disabled={props.pending}
              checked={props.value.uiVideoDemo}
              label={t("settingUiVideoDemo")}
              onChange={uiVideoDemo => props.onChange({ uiVideoDemo })}
            />
          </View>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 4 }}>
          <View style={{ gap: 4, marginBottom: 12 }}>
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.faint }}>{t("settingRuntimeSectionMemory")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingMemoryLimitsDesc")}</Text>
          </View>
          <Each of={[...MEMORY_LIMIT_FIELDS]} key={f => f.key}>
            {(field, idx) => (
              <NumericFieldRow
                field={field()}
                value={props.value[field().key]}
                disabled={props.pending}
                isFirst={idx() === 0}
                onChange={next => props.onChange({ [field().key]: next })}
              />
            )}
          </Each>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 14 }}>
          <Press
            onPress={() => deliveryOpen.set(!deliveryOpen())}
            hoverStyle={{ backgroundColor: alpha(colors.text, 0.04) }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              borderRadius: 8,
              paddingHorizontal: 4,
              paddingVertical: 4,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Icon name={deliveryOpen() ? "chevron-down" : "chevron"} size={14} tint={colors.faint} />
              <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("settingRuntimeSectionDelivery")}</Text>
            </View>
            <Text style={{ fontSize: 11, color: colors.faint }}>{t("channelChatAdvancedHint")}</Text>
          </Press>
          <If when={deliveryOpen()}>
            <View style={{ borderTopWidth: 1, borderTopColor: colors.line, marginTop: 12, paddingTop: 12 }}>
              <Each of={[...DELIVERY_FIELDS]} key={f => f.key}>
                {(field, idx) => (
                  <NumericFieldRow
                    field={field()}
                    value={props.value[field().key]}
                    disabled={props.pending}
                    isFirst={idx() === 0}
                    onChange={next => props.onChange({ [field().key]: next })}
                  />
                )}
              </Each>
            </View>
          </If>
        </View>
      </View>

      <StickySaveBar
        dirty={dirty()}
        valid={valid()}
        pending={props.pending}
        error={props.failed ? t("settingSaveFailed") : (dirty() && !valid() ? t("settingInvalid") : null)}
        onDiscard={props.onDiscard}
        onSave={submit}
      />
    </View>
  );
}
