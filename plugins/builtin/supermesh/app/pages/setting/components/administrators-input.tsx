/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/administrators-input.tsx */
import { signal, Text, View } from "nsh";
import { alpha, colors, Icon, Input, Press, smColor } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import type { DshSupermeshKey } from "../../../locale";

const USERNAME_PATTERN = /^[a-z0-9][\w.-]{0,254}$/i;
const CHANNEL_IDENTITY_PATTERN = /^[^\s,]{1,256}$/;

export function isValidAdministrator(name: string): boolean {
  return USERNAME_PATTERN.test(name);
}

export function isValidChannelAdministrator(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && CHANNEL_IDENTITY_PATTERN.test(trimmed);
}

export function AdministratorsInput(props: {
  id: string;
  value: string[];
  disabled: boolean;
  invalid: boolean;
  describedBy: string;
  onChange: (next: string[]) => void;
  opaque?: boolean;
  placeholderKey?: DshSupermeshKey;
  invalidKey?: DshSupermeshKey;
}) {
  const { t } = useTranslation();
  const adding = signal(false);
  const draft = signal("");
  const draftError = signal(false);

  const items = () => props.value.map(name => name.trim()).filter(Boolean);
  const placeholderKey = () => props.placeholderKey ?? "settingAdministratorsPlaceholder";
  const invalidKey = () => props.invalidKey ?? "settingAdministratorsInvalid";

  const commit = (raw: string, keepOpen = false): boolean => {
    const tokens = raw.split(/[,\s]+/).map(token => token.trim()).filter(Boolean);
    if (tokens.length === 0) {
      draft.set("");
      draftError.set(false);
      if (!keepOpen) adding.set(false);
      return true;
    }
    const current = items();
    const next = [...current];
    const seen = new Set(current.map(name => name.toLowerCase()));
    const bad: string[] = [];
    const validate = props.opaque ? isValidChannelAdministrator : isValidAdministrator;
    for (const token of tokens) {
      if (!validate(token) || next.length >= 100) {
        bad.push(token);
        continue;
      }
      if (!seen.has(token.toLowerCase())) {
        seen.add(token.toLowerCase());
        next.push(token);
      }
    }
    if (next.length !== current.length) props.onChange(next);
    draft.set(bad.join(" "));
    draftError.set(bad.length > 0);
    if (bad.length === 0 && !keepOpen) adding.set(false);
    return bad.length === 0;
  };

  const remove = (target: string) => {
    props.onChange(items().filter(item => item !== target));
  };

  const hasError = () => props.invalid || draftError();

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Each of={items()} key={(name) => name}>
          {(name) => (
            <View
              style={{
                height: 28,
                maxWidth: "100%",
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.raised,
                paddingLeft: 10,
                paddingRight: 6,
              }}
            >
              <Text style={{ fontSize: 12, color: colors.text, numberOfLines: 1 }}>{name()}</Text>
              <Press
                disabled={props.disabled}
                accessibilityLabel={t("settingAdministratorsRemove", { name: name() })}
                onPress={() => remove(name())}
                hoverStyle={{ backgroundColor: alpha(colors.text, 0.08) }}
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 4,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="close" size={11} tint={colors.faint} />
              </Press>
            </View>
          )}
        </Each>

        <If when={adding()} else={
          <Press
            disabled={props.disabled || items().length >= 100}
            onPress={() => adding.set(true)}
            hoverStyle={{ backgroundColor: alpha(colors.text, 0.05) }}
            style={{
              height: 28,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              borderRadius: 8,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: colors.border,
              paddingHorizontal: 10,
            }}
          >
            <Icon name="plus" size={12} tint={colors.muted} />
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("settingAdministratorsAdd")}</Text>
          </Press>
        }>
          <Input
            autoFocus={true}
            value={draft()}
            disabled={props.disabled}
            autoComplete="off"
            autoCorrect={false}
            autoCapitalize="none"
            placeholder={t(placeholderKey())}
            accessibilityLabel={t(placeholderKey())}
            style={{
              height: 28,
              width: 176,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: hasError() ? smColor("red") : smColor("blue"),
              backgroundColor: colors.surface,
              paddingHorizontal: 10,
              fontSize: 12,
              color: colors.text,
              placeholderColor: colors.faint,
            }}
            onChange={({ value }) => {
              if (/[,\s]$/.test(value)) {
                commit(value, true);
                return;
              }
              draft.set(value);
              draftError.set(false);
            }}
            onKeyPress={({ key }) => {
              if (key === "Escape") {
                draft.set("");
                draftError.set(false);
                adding.set(false);
              }
            }}
            onSubmit={({ text }) => {
              commit(text, false);
            }}
            onBlur={() => {
              commit(draft(), false);
            }}
          />
        </If>
      </View>

      <If when={hasError()}>
        <Text style={{ fontSize: 12, color: smColor("red") }}>{t(invalidKey())}</Text>
      </If>
    </View>
  );
}
