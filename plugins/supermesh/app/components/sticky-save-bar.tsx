/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/sticky-save-bar.tsx */
import { Text, View } from "nsh";
import { useTranslation } from "../hooks/use-translation";
import { Button, colors, smColor } from "./primitives";

export function StickySaveBar(props: {
  dirty: boolean;
  valid?: boolean;
  pending: boolean;
  saveLabel?: string;
  notice?: string | null;
  error?: string | null;
  onDiscard: () => void;
  onSave?: () => void;
}) {
  const { t } = useTranslation();
  const isValid = () => props.valid !== false;
  return (
    <View style={{
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      paddingHorizontal: 20,
      paddingVertical: 12,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 10,
    }}>
      <View style={{ flex: 1, minWidth: 120 }}>
        <If when={!!props.error} else={
          <If when={!!props.notice} else={
            <If when={props.dirty}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: smColor("blue") }} />
                <Text style={{ fontSize: 12, color: colors.muted }}>{t("settingUnsavedHint")}</Text>
              </View>
            </If>
          }>
            <Text style={{ fontSize: 12, color: colors.muted }}>{props.notice!}</Text>
          </If>
        }>
          <Text style={{ fontSize: 12, color: smColor("red") }}>{props.error!}</Text>
        </If>
      </View>
      <Button size="small" variant="ghost" disabled={props.pending || !props.dirty} label={t("settingDiscard")} onPress={props.onDiscard} />
      <Button
        size="small"
        variant="primary"
        busy={props.pending}
        disabled={props.pending || !props.dirty || !isValid()}
        label={props.pending ? t("channelSaving") : (props.saveLabel ?? t("settingSave"))}
        onPress={() => props.onSave?.()}
      />
    </View>
  );
}
