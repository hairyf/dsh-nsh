/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/mesh-bot-create.tsx */
import { signal, Text, View } from "nsh";
import { Button, colors, Input, inputLook, smColor } from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";

export function MeshBotCreate(props: {
  available: boolean;
  recreate: boolean;
  busy: boolean;
  error: Error | null;
  onClearError: () => void;
  onCreate: (name: string) => void;
}) {
  const { t } = useTranslation();
  const name = signal("Mesh");
  const trimmed = () => name().trim();
  const nameError = () =>
    props.error?.message.includes("bot_name_taken")
      ? "channelDsBotNameTaken"
      : props.error?.message.includes("invalid_mesh_bot_name")
        ? "channelDsBotNameInvalid"
        : null;
  const invalid = () => Boolean(nameError()) || !trimmed();

  const submit = () => {
    if (props.available && !props.busy && trimmed()) props.onCreate(trimmed());
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 180, gap: 6 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>{t("channelDsBotName")}</Text>
          <Input
            {...inputLook({ invalid: invalid() })}
            value={name()}
            maxLength={40}
            autoComplete="off"
            disabled={!props.available || props.busy}
            accessibilityLabel={t("channelDsBotName")}
            style={[inputLook({ invalid: invalid() }).style, { fontSize: 12, height: 32 }]}
            onChange={({ value }) => {
              name.set(value);
              if (props.error) props.onClearError();
            }}
            onSubmit={submit}
          />
        </View>
        <Button
          size="small"
          variant="primary"
          busy={props.busy}
          disabled={!props.available || props.busy || !trimmed()}
          label={t(props.busy ? "channelDsBotCreating" : props.recreate ? "channelDsBotRecreate" : "channelDsBotCreate")}
          onPress={submit}
        />
      </View>
      <If when={!props.available}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("channelDsBotSetup")}</Text>
      </If>
      <If when={!!props.error}>
        <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
          {t(nameError() ?? "channelDsBotCreateFailed")}
        </Text>
      </If>
    </View>
  );
}
