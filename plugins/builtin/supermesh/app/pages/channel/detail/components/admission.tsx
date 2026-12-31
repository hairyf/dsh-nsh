/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/admission.tsx */
import { Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshAdministrator, getApiSupermeshSetting } from "../../../../apis";
import type { GetApiSupermeshChannelResponse } from "../../../../apis/index.type";
import { Button, smColor, smTint } from "../../../../components/primitives";
import { keys } from "../../../../config/query-keys";
import { useActions } from "../../../../hooks/use-store";
import { useTranslation } from "../../../../hooks/use-translation";

export function AdmissionNotice(props: { channel?: GetApiSupermeshChannelResponse[number] }) {
  const { t } = useTranslation();
  const { go, setSettingSection } = useActions();
  const setting = createQuery(() => ({
    queryKey: keys.setting,
    queryFn: () => getApiSupermeshSetting(),
  }));
  const administrators = createQuery(() => ({
    queryKey: keys.administrator,
    queryFn: () => getApiSupermeshAdministrator(),
  }));

  const empty = () =>
    setting.data !== undefined
    && administrators.data !== undefined
    && Boolean(props.channel)
    && setting.data.administrators.length === 0
    && !administrators.data.some(row => row.channelId === props.channel!.id && row.enabled);

  const drop = () => (props.channel?.lastDrop?.reason === "not_administrator" ? props.channel.lastDrop : null);

  return (
    <If when={empty() || Boolean(drop())}>
      <View style={{
        gap: 8,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: smColor("red"),
        backgroundColor: smTint("red", 0.05),
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}>
        <If when={empty()}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red"), flexShrink: 1 }}>
              {t("channelAdministratorsMissing")}
            </Text>
            <Button
              size="small"
              variant="secondary"
              label={t("channelAdministratorsConfigure")}
              onPress={() => {
                setSettingSection("general");
                go("setting");
              }}
            />
          </View>
        </If>
        <If when={Boolean(drop())}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
            {t("channelLastDropNotAdministrator", {
              actor: drop()!.actor,
              time: new Date(drop()!.at).toLocaleString(),
            })}
          </Text>
        </If>
      </View>
    </If>
  );
}
