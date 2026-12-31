/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/channel/detail/components/environment.tsx */
import { PathLabel } from "../../../../../../../../client/components/native/path-label";
import { signal, Text, View } from "nsh";
import type { GetApiSupermeshChannelResponse } from "../../../../apis/index.type";
import { colors, Icon, Press } from "../../../../components/primitives";
import { useTranslation } from "../../../../hooks/use-translation";
import { Section } from "./section";

function CredentialPath(props: { path: string }) {
  const { t } = useTranslation();
  const visible = signal(false);
  const label = () => t(visible() ? "channelCredentialHidePath" : "channelCredentialShowPath");
  const separator = () => Math.max(props.path.lastIndexOf("/"), props.path.lastIndexOf("\\"));
  const masked = () => {
    const sep = separator();
    return sep < 0 ? "••••" : `…${props.path.slice(sep)}`;
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
      <If when={visible()} else={
        <Text style={{ fontSize: 12, lineHeight: 16, color: colors.text, fontFamily: "monospace", flexShrink: 1, userSelect: "text" }}>
          {masked()}
        </Text>
      }>
        <PathLabel path={props.path} />
      </If>
      <Press
        onPress={() => visible.set(!visible())}
        accessibilityLabel={label()}
        style={{
          width: 24,
          height: 24,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={visible() ? "eye-off" : "eye"} size={15} tint={colors.muted} />
      </Press>
    </View>
  );
}

export function Environment(props: {
  channel?: GetApiSupermeshChannelResponse[number];
  description: string;
}) {
  const { t } = useTranslation();
  const locations = () => props.channel?.credentialLocations ?? [];
  const account = () => props.channel?.accounts.find(item => item.role === "bot")?.name;
  const host = () => {
    const site = props.channel?.host || props.channel?.defaultHost;
    if (!site) return null;
    try {
      const url = new URL(site);
      return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
    } catch {
      return null;
    }
  };
  const commonPath = () => {
    const list = locations();
    if (list.length === 0) return undefined;
    return list.every(item => item.path === list[0]?.path) ? list[0]?.path : undefined;
  };
  const allUnset = () => locations().every(item => item.source === "unset");

  return (
    <View style={{ minWidth: 0, gap: 8 }}>
      <Section title={t("channelIdentity")} description={props.description}>
        <View style={{ minWidth: 0, gap: 16 }}>
          <If when={!!host()}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelSite")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: colors.text, userSelect: "text" }}>{host()!}</Text>
            </View>
          </If>
          <If when={!!account()}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelAccount")}</Text>
              <Text style={{ fontSize: 12, lineHeight: 16, color: colors.text, userSelect: "text" }}>{account()!}</Text>
            </View>
          </If>
          <If when={!!commonPath()}>
            <View style={{ gap: 4 }}>
              <Text style={{ fontSize: 12, color: colors.muted }}>
                {t(allUnset() ? "channelCredentialTarget" : "channelCredentialLocation")}
              </Text>
              <CredentialPath path={commonPath()!} />
            </View>
          </If>
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelCredentialRefs")}</Text>
            <If when={locations().length > 0} else={
              <Text style={{ fontSize: 12, lineHeight: 16, color: colors.text }}>
                {t(!props.channel ? "commonLoading" : props.channel.hasCredential ? "channelConfigured" : "channelNotConfigured")}
              </Text>
            }>
              <View style={{ gap: 6 }}>
                <Each of={locations()} key={item => `${props.channel?.id ?? ""}:${item.ref}`}>
                  {item => (
                    <View style={{ gap: 2 }}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                        <Text style={{ fontSize: 12, lineHeight: 16, color: colors.text, fontFamily: "monospace", userSelect: "text" }}>
                          {item().ref}
                        </Text>
                        <If when={item().source === "unset"}>
                          <Text style={{ fontSize: 12, color: colors.faint }}>{t("channelNotConfigured")}</Text>
                        </If>
                        <If when={item().source === "env"}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>{t("channelCredentialEnv")}</Text>
                        </If>
                        <If when={!item().path && (item().source === "user-env" || item().source === "project-env")}>
                          <Text style={{ fontSize: 12, color: colors.muted }}>{item().source}</Text>
                        </If>
                      </View>
                      <If when={!commonPath() && !!item().path}>
                        <CredentialPath path={item().path!} />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </View>
      </Section>
      <Text style={{ paddingHorizontal: 4, fontSize: 12, lineHeight: 18, color: colors.faint }}>
        {t("channelSecurityNotice")}
      </Text>
    </View>
  );
}
