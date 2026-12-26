/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/preset-select.tsx */
import { signal } from "nsh";
import type { GetApiSupermeshAgentPresetResponse } from "../../../apis/index.type";
import {
  DropdownButton,
  Menu,
  MenuAction,
  menuPopup,
  Separator,
} from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import type { T } from "../../../locale";

type PresetOption = GetApiSupermeshAgentPresetResponse["presets"][number];

const BUILTIN_COPY = {
  standard: { name: "presetStandardName", description: "presetStandardDescription" },
  ptc: { name: "presetPtcName", description: "presetPtcDescription" },
  minimal: { name: "presetMinimalName", description: "presetMinimalDescription" },
  cordis: { name: "presetCordisName", description: "presetCordisDescription" },
} as const;

function presetCopy(preset: Pick<PresetOption, "id" | "name" | "description">, t: T): { name: string; description?: string } {
  const builtin = BUILTIN_COPY[preset.id as keyof typeof BUILTIN_COPY];
  if (builtin) return { name: t(builtin.name), description: t(builtin.description) };
  return { name: preset.name ?? preset.id, description: preset.description };
}

export function PresetSelect(props: {
  catalog: GetApiSupermeshAgentPresetResponse;
  value: string | null;
  pending: boolean;
  disabled?: boolean;
  onSelect: (preset: string | null) => Promise<void>;
}) {
  const { t } = useTranslation();
  const open = signal(false);

  const defaultPreset = () => props.catalog.presets.find(preset => preset.id === props.catalog.defaultId);
  const defaultName = () => {
    const dp = defaultPreset();
    return dp ? presetCopy(dp, t).name : (props.catalog.defaultId ?? t("settingWorkerPresetDefaultTag"));
  };
  const selectedPreset = () => props.value ? props.catalog.presets.find(preset => preset.id === props.value) : undefined;
  const isDefault = () => props.value === null;
  const primaryLabel = () => {
    if (isDefault()) return defaultName();
    const sel = selectedPreset();
    return sel ? presetCopy(sel, t).name : (props.value ?? "");
  };
  const buttonLabelText = () =>
    isDefault() ? `${primaryLabel()} · ${t("settingWorkerPresetDefaultTag")}` : primaryLabel();

  return (
    <Menu
      open={open()}
      onOpenChange={({ open: next }) => open.set(next)}
      align="end"
      placement="bottom"
      margin={8}
      offset={4}
      {...menuPopup()}
      trigger={
        <DropdownButton
          size="small"
          variant="secondary"
          label={buttonLabelText()}
          busy={props.pending}
          disabled={Boolean(props.disabled) || props.pending}
          accessibilityLabel={`${t("settingWorkerPreset")}: ${primaryLabel()}`}
          style={{ maxWidth: 240 }}
        />
      }
    >
      <MenuAction
        label={t("settingWorkerPresetDefault", { name: defaultName() })}
        checked={props.value === null}
        onSelect={() => {
          open.set(false);
          void props.onSelect(null);
        }}
      />
      <If when={props.catalog.presets.length > 0}>
        <Separator />
      </If>
      <Each of={[...props.catalog.presets]} key={preset => preset.id}>
        {preset => {
          const copy = () => presetCopy(preset(), t);
          const itemLabel = () => preset().broken
            ? `${copy().name} · ${t("settingWorkerPresetBroken")}`
            : copy().name;
          return (
            <MenuAction
              label={itemLabel()}
              checked={props.value === preset().id}
              disabled={Boolean(preset().broken)}
              onSelect={() => {
                open.set(false);
                void props.onSelect(preset().id);
              }}
            />
          );
        }}
      </Each>
    </Menu>
  );
}
