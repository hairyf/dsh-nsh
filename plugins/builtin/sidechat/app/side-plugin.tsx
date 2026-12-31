import { computed, Text, View } from "nsh";
import { Button, colors, Spinner } from "../../../../client/components/gallery-ui";
import { sidePluginMessage, useSidePlugin } from "../shared/setup";
export { useSidePlugin };
import { note, type DetailData } from "../../../../client/app/features/workspace/parts";

export function SidePluginPrompt(p: { model: DetailData; state: ReturnType<typeof useSidePlugin> }) {
  const { t } = p.model, { phase, check, install, restart, busy } = p.state;
  const message = computed(() => sidePluginMessage(p.state, t));
  return <View style={{ alignItems: "center", maxWidth: 360, gap: 14 }}>
    <Text style={{ ...note(), textAlign: "center", fontSize: 14, lineHeight: 21 }}>{message()}</Text>
    <If when={phase() === "checking" || phase() === "installing"}><Spinner size={18} tint={colors.muted} /></If>
    <If when={["missing", "disabled", "failed"].includes(phase())}>
      <Button testID="side-install" label={phase() === "disabled" ? t("启用旁问", "Enable side chat") : phase() === "failed" ? t("重试", "Retry") : t("安装旁问插件", "Install side chat")} onPress={() => void install()} />
    </If>
    <If when={phase() === "restart"}><Button disabled={busy()} label={t("重启内核", "Restart DSH")} onPress={restart} /></If>
    <If when={["unavailable", "offline", "approval", "restricted"].includes(phase())}><Button variant="secondary" label={t("重新检查", "Check again")} onPress={() => void check(true)} /></If>
  </View>;
}
