import { Text, View } from "nsh";
import { Button, colors, Spinner } from "../../components/gallery-ui";
import type { MobileConnection } from "../utils/mobile-connection";
import { remoteAdvice } from "../utils/remote-issue";

export function ReconnectNotice(p: {
  connection: MobileConnection;
  zh: boolean;
  top: number;
  session: boolean;
}) {
  const c = p.connection;
  const t = (zh: string, en: string) => (p.zh ? zh : en);
  const retry = () => c.reconnecting() && c.issue() !== "network" && !c.busy();
  return (
    <If when={c.reconnecting() || p.session}>
      <View
        testID="remote-reconnecting"
        class="bg-muted rounded-full"
        style={{
          position: "absolute",
          top: p.top,
          zIndex: 1,
          alignSelf: "center",
          maxWidth: "94%",
          pointerEvents: retry() ? "auto" : "none",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 13,
          minHeight: 30,
          gap: 8,
        }}
      >
        <If when={!retry()}>
          <Spinner size={14} tint={colors.muted} />
        </If>
        <Text
          style={{ fontSize: 13, flexShrink: 1, color: retry() ? colors.danger : colors.muted }}
        >
          {retry() ? remoteAdvice(c.issue(), t) : t("正在重新连接…", "Reconnecting…")}
        </Text>
        <If when={retry()}>
          <Button
            testID="reconnect-retry"
            variant="ghost"
            label={t("重试", "Retry")}
            onPress={() => void c.resumeRemote()}
          />
        </If>
      </View>
    </If>
  );
}
