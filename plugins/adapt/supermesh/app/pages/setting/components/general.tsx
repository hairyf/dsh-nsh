/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/general.tsx */
import { signal, Text, View } from "nsh";
import type { PatchApiSupermeshSettingBody } from "../../../apis/index.type";
import {
  colors,
  DropdownButton,
  Input,
  Menu,
  MenuAction,
  menuPopup,
  smColor,
  SmSwitch,
} from "../../../components/primitives";
import { StickySaveBar } from "../../../components/sticky-save-bar";
import { useTranslation } from "../../../hooks/use-translation";
import {
  administratorSignature,
  INFERRED_MODES,
  isValidPublicBaseUrl,
  type RuntimeSettings,
} from "../../../store/setting";
import type { InferredMode } from "../../../types/admission";
import { isValidAdministrator } from "./administrators-input";
import { AdministratorsSetting } from "./administrators-setting";

const INFERRED_COPY = {
  off: { label: "settingInferredOff", description: "settingInferredOffDesc" },
  observe: { label: "settingInferredObserve", description: "settingInferredObserveDesc" },
  auto: { label: "settingInferredAuto", description: "settingInferredAutoDesc" },
} as const;

let nextGeneralId = 0;

export function General(props: {
  value: RuntimeSettings;
  baseline: RuntimeSettings;
  pending: boolean;
  failed: boolean;
  onChange: (patch: Partial<RuntimeSettings>) => void;
  onDiscard: () => void;
  onSave: (patch: PatchApiSupermeshSettingBody) => Promise<void>;
}) {
  const { t } = useTranslation();
  const id = `sm-general-${++nextGeneralId}`;
  const policyOpen = signal(false);

  const names = () => props.value.administrators.map(name => name.trim()).filter(Boolean);
  const adminsValid = () => names().length <= 100 && names().every(isValidAdministrator);
  const publicUrlValid = () => isValidPublicBaseUrl(props.value.publicBaseUrl);
  const valid = () => adminsValid() && publicUrlValid();
  const dirty = () =>
    administratorSignature(props.value.administrators) !== administratorSignature(props.baseline.administrators)
    || props.value.inferred !== props.baseline.inferred
    || props.value.publicBaseUrl.trim() !== props.baseline.publicBaseUrl.trim()
    || props.value.autoArchiveWorkers !== props.baseline.autoArchiveWorkers;

  const submit = () => {
    if (!dirty() || !valid() || props.pending) return;
    const trimmedBase = props.value.publicBaseUrl.trim();
    void props.onSave({
      administrators: names(),
      inferred: props.value.inferred,
      publicBaseUrl: trimmedBase || null,
      autoArchiveWorkers: props.value.autoArchiveWorkers,
    });
  };

  return (
    <View style={{ gap: 16 }}>
      <View style={{
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: "hidden",
      }}>
        <View style={{ paddingHorizontal: 20, paddingVertical: 12, gap: 4 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("settingGeneral")}</Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("settingGeneralDescription")}</Text>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16, gap: 12 }}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t("settingAdministrators")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingAdministratorsHelp")}</Text>
          </View>
          <AdministratorsSetting
            value={props.value.administrators}
            disabled={props.pending}
            invalid={!adminsValid()}
            describedBy={`${id}-help`}
            onChange={administrators => props.onChange({ administrators })}
          />
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 20, paddingVertical: 16, gap: 8 }}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t("settingPublicBaseUrl")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingPublicBaseUrlHelp")}</Text>
          </View>
          <Input
            value={props.value.publicBaseUrl}
            disabled={props.pending}
            placeholder={t("settingPublicBaseUrlPlaceholder")}
            accessibilityLabel={t("settingPublicBaseUrl")}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              maxWidth: 512,
              height: 32,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: !publicUrlValid() ? smColor("red") : colors.border,
              backgroundColor: colors.surface,
              paddingHorizontal: 10,
              fontSize: 12,
              color: colors.text,
              placeholderColor: colors.faint,
            }}
            onChange={({ value }) => props.onChange({ publicBaseUrl: value })}
          />
          <If when={!publicUrlValid()}>
            <Text style={{ fontSize: 12, color: smColor("red") }}>{t("settingPublicBaseUrlInvalid")}</Text>
          </If>
        </View>

        <View style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          borderTopWidth: 1,
          borderTopColor: colors.line,
          paddingHorizontal: 20,
          paddingVertical: 16,
        }}>
          <View style={{ flex: 1, minWidth: 220, gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t("settingInferred")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingInferredHelp")}</Text>
          </View>
          <Menu
            open={policyOpen()}
            onOpenChange={({ open }) => policyOpen.set(open)}
            align="end"
            placement="bottom"
            margin={8}
            offset={4}
            {...menuPopup()}
            trigger={
              <DropdownButton
                size="small"
                variant="secondary"
                label={t(INFERRED_COPY[props.value.inferred].label)}
                disabled={props.pending}
                accessibilityLabel={t("settingInferred")}
              />
            }
          >
            <Each of={[...INFERRED_MODES]} key={m => m}>
              {mode => (
                <MenuAction
                  label={`${t(INFERRED_COPY[mode()].label)} · ${t(INFERRED_COPY[mode()].description)}`}
                  checked={props.value.inferred === mode()}
                  onSelect={() => {
                    policyOpen.set(false);
                    props.onChange({ inferred: mode() as InferredMode });
                  }}
                />
              )}
            </Each>
          </Menu>
        </View>

        <View style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          borderTopWidth: 1,
          borderTopColor: colors.line,
          paddingHorizontal: 20,
          paddingVertical: 16,
        }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>{t("settingAutoArchiveWorkers")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("settingAutoArchiveWorkersHelp")}</Text>
          </View>
          <SmSwitch
            disabled={props.pending}
            checked={props.value.autoArchiveWorkers}
            label={t("settingAutoArchiveWorkers")}
            onChange={autoArchiveWorkers => props.onChange({ autoArchiveWorkers })}
          />
        </View>
      </View>

      <StickySaveBar
        dirty={dirty()}
        valid={valid()}
        pending={props.pending}
        error={props.failed ? t("settingGeneralSaveFailed") : null}
        onDiscard={props.onDiscard}
        onSave={submit}
      />
    </View>
  );
}
