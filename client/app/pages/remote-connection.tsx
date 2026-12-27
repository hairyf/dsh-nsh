import { effect, linkedSignal, safeArea, Text, View } from "nsh";
import { Link, Toast } from "nsh/base";
import { colors, Spinner } from "../../components/gallery-ui";
import type { MobileConnection } from "../utils/mobile-connection";
import { remoteAdvice } from "../utils/remote-issue";
import { GlassKey } from "../shell/chrome";

interface ConnectionProps {
  connection: MobileConnection;
  zh: boolean;
  devices: () => void;
}

function ConnectionActions(p: ConnectionProps & { retry: boolean }) {
  const retry = () => p.zh ? "重试" : "Retry";
  const devices = () => p.zh ? "切换设备" : "Switch device";
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 18 }}>
    <If when={p.retry}>
      <Link testID="remote-retry" href="/retry" openWith="app" accessibilityLabel={retry()}
        disabled={p.connection.busy()} onOpen={() => void p.connection.resumeRemote()}
        style={{ minHeight: 44, minWidth: 44, justifyContent: "center" }}>
        <Text style={{ color: p.connection.busy() ? colors.muted : colors.accent, fontSize: 13, textAlign: "center" }}>{retry()}</Text>
      </Link>
    </If>
    <Link testID="remote-devices" href="/devices" openWith="app" accessibilityLabel={devices()} onOpen={p.devices}
      style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={{ color: colors.accent, fontSize: 13 }}>{devices()}</Text>
    </Link>
  </View>;
}

// The connection takes the place of the unverified conversation, not the shell.
export function RemoteConnection(p: ConnectionProps & { compact: boolean; menu: () => void }) {
  const c = p.connection;
  const t = (zh: string, en: string) => p.zh ? zh : en;
  const failed = () => !!c.restoreError();
  return <View testID="remote-connection" style={{ flex: 1, paddingTop: safeArea().top, paddingBottom: safeArea().bottom }}>
    <View style={{ flexDirection: "row", alignItems: "center", paddingTop: 4, paddingBottom: 8, paddingHorizontal: 10 }}>
      <If when={p.compact}><GlassKey testID="chat-open-drawer" label={t("打开侧栏", "Open sidebar")} icon="sidebar" action={p.menu} /></If>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: "600", color: colors.text, textAlign: "center", numberOfLines: 1,
        paddingRight: p.compact ? 44 : 0 }}>{c.activeTitle(p.zh)}</Text>
    </View>
    <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24, gap: 12 }}>
      <If when={c.issue() === "network" || c.busy()}><Spinner size={18} tint={colors.accent} /></If>
      <Text style={{ color: c.issue() === "network" ? colors.muted : colors.danger, fontSize: 13, lineHeight: 18, textAlign: "center", maxWidth: 360 }}>
        {failed() ? remoteAdvice(c.issue(), t) : t("正在连接…", "Connecting…")}
      </Text>
      <ConnectionActions connection={c} zh={p.zh} retry={failed()} devices={p.devices} />
    </View>
  </View>;
}

export function ReconnectNotice(p: ConnectionProps & { inset: number }) {
  const c = p.connection;
  const t = (zh: string, en: string) => p.zh ? zh : en;
  const blocked = () => c.issue() !== "network";
  const delayed = linkedSignal(() => { c.reconnecting(); blocked(); return false; });
  effect(() => {
    if (!c.reconnecting() || blocked()) return;
    const timer = setTimeout(() => delayed.set(true), 1_500);
    return () => clearTimeout(timer);
  });
  const label = () => blocked() ? remoteAdvice(c.issue(), t) : t("正在重新连接…", "Reconnecting…");
  return <If when={c.reconnecting() && (blocked() || delayed())}>
    <View style={{ position: "absolute", top: p.inset + 58, left: 16, right: 16, alignItems: "center", pointerEvents: blocked() ? "auto" : "none" }}>
      <Toast testID="remote-reconnecting" swipeDirection={null} accessibilityLabel={label()}
        style={{ maxWidth: "100%", backgroundColor: colors.surface, borderWidth: 0.5, borderColor: colors.line,
          borderRadius: blocked() ? 18 : 999, paddingHorizontal: 12, paddingVertical: 5, alignItems: "center" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <If when={!blocked()}><Spinner size={14} tint={colors.muted} /></If>
          <Text style={{ fontSize: 13, flexShrink: 1, color: blocked() ? colors.danger : colors.muted }}>{label()}</Text>
        </View>
        <If when={blocked()}><ConnectionActions connection={c} zh={p.zh} retry devices={p.devices} /></If>
      </Toast>
    </View>
  </If>;
}
