import { computed, effect, linkedSignal, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { colors, Icon } from "../../../../client/components/gallery-ui";
import { copyText } from "../../../../client/components/native/path-label";
import { activeRemote, workspacePath } from "../../../../client/app/features/ssh-workspace/active";
import { Tool } from "../../../../client/app/features/sessions/controls";
import { note, row } from "../../../../client/app/features/workspace/parts";
import { translator } from "../../../../client/app/pages/layout";
import type { DshStore } from "../../../../client/shared/app-store";
import { localKind } from "./local-targets";

export function HostServices(p: { store: DshStore }) {
  const t = translator(p.store);
  const remote = computed(() => {
    const current = activeRemote(workspacePath(p.store));
    if (current && !localKind(current.hostId) && current.latency() !== "reconnecting")
      return current;
  });
  const retry = signal(0);
  const source = computed(() => ({ session: remote(), generation: retry() }));
  const ports = linkedSignal((): number[] => {
    source();
    return [];
  });
  const loading = linkedSignal(() => !!source().session);
  const error = linkedSignal((): boolean => {
    source();
    return false;
  });
  effect(() => {
    const { session } = source();
    if (!session) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (timer !== undefined) loading.set(true);
      try {
        const result = await session.call("listeners", {});
        if (disposed || remote() !== session) return;
        ports.set(result.ports);
        timer = setTimeout(refresh, 5000);
      } catch {
        if (disposed || remote() !== session) return;
        ports.set([]);
        error.set(true);
      } finally {
        if (!disposed) loading.set(false);
      }
    };
    void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  });
  return (
    <If when={!!remote()}>
      <View testID="ssh-services" style={{ borderTopWidth: 0.5, borderTopColor: colors.line, marginTop: 4, padding: 8, gap: 4 }}>
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text style={{ ...note(), fontWeight: "600" }}>{t("开发服务", "Development services")}</Text>
          <Tool
            compact
            testID="ssh-services-refresh"
            name="reload"
            disabled={loading()}
            label={error() ? t("重试", "Retry") : t("刷新", "Refresh")}
            onPress={() => retry.update((value) => value + 1)}
          />
        </View>
        <If when={!ports().length}>
          <Text style={note()}>{error() ? t("无法读取监听端口，请重试。", "Cannot read listening ports. Retry.")
            : loading() ? t("正在读取…", "Loading…") : t("暂无开发服务", "No development services")}</Text>
        </If>
        <Each of={ports()} key={port => port}>
          {port => <Button testID={"ssh-port-" + port()} accessibilityLabel={t("复制端口 ", "Copy port ") + port()}
            style={{ ...row, minHeight: 30, gap: 8 }} hoverStyle={{ backgroundColor: colors.raised }}
            onPress={() => void copyText(String(port()), p.store.settings().lang === "zh-CN", undefined, t("已复制端口", "Port copied"))}>
            <Icon name="link" size={15} tint={colors.muted} />
            <Text style={{ color: colors.text, flex: 1, fontSize: 13 }}>{"localhost:" + port()}</Text>
            <Icon name="copy" size={15} tint={colors.muted} />
          </Button>}
        </Each>
      </View>
    </If>
  );
}
