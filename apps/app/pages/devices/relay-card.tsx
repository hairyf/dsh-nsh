import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Appear, Button, colors, Icon, inputLook, mono, Toggle } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import type { GatewayRelayPatch } from "../../../../shared/contracts/gateway";
import { Tool } from "../../ui/sidebar/controls";
import { translator } from "../layout";
import { normalizedRelayUrl, type GatewayController } from "./gateway";
import { Caption, DeviceAction, DeviceGlyph, Heading, pane, Pill } from "./parts";

export function RelayCard(p: { store: DshStore; controller: GatewayController }) {
  const t = translator(p.store);
  const relay = () => p.controller.gateway()?.relay;
  const editing = signal(false);
  const url = signal("");
  const token = signal("");
  const clear = signal(false);
  const hidden = signal(true);
  const invalid = signal(false);
  const failed = signal(false);
  let enableOnSave = false;
  const status = () => {
    if (!relay()?.enabled) return t("已关闭", "Off");
    switch (relay()?.status) {
      case "connecting": return t("正在连接…", "Connecting…");
      case "connected": return t("已连接", "Connected");
      case "error": return t("连接出错", "Error");
      default: return t("待机", "Standby");
    }
  };
  const editor = (open: boolean, enable = false) => {
    enableOnSave = enable;
    url.set(relay()?.url ?? "");
    token.set("");
    clear.set(false);
    hidden.set(true);
    invalid.set(false);
    failed.set(false);
    editing.set(open);
  };
  const configure = (patch: GatewayRelayPatch) => {
    const ok = p.controller.run("remote/gatewayRelay", patch);
    failed.set(!ok);
    return ok;
  };
  const toggle = (enabled: boolean) => {
    if (enabled && !relay()?.url) editor(true, true);
    else configure({ enabled });
  };
  const save = () => {
    const current = relay();
    if (!current) return;
    const next = normalizedRelayUrl(url());
    if (!next && (url().trim() || enableOnSave)) { invalid.set(true); return; }
    const patch: GatewayRelayPatch = { url: next };
    if (!next) patch.enabled = false;
    else if (enableOnSave || (!current.enabled && !current.url)) patch.enabled = true;
    // Never send the former host's token to a new relay.
    if (next && token().trim()) patch.token = token().trim();
    else if (clear() || !next || next !== current.url) patch.token = null;
    if (configure(patch)) editor(false);
  };
  const tokenHint = () => clear() ? t("保存后将清除已配置令牌", "Saving will remove the token")
    : relay()?.hasToken ? t("已配置，留空保持不变", "Leave blank to keep the token")
    : t("仅中继启用 RELAY_TOKEN 时填写", "Only if the relay requires RELAY_TOKEN");
  return <View testID="devices-relay-card" style={{ ...pane(), paddingLeft: 22, paddingRight: 20, paddingVertical: 16, gap: 6 }}>
    <View style={{ flexDirection: "row", alignItems: "center", columnGap: 8, rowGap: 4, flexWrap: "wrap" }}>
      <DeviceGlyph name="relay" size={17} />
      <Heading text={t("自建中继", "Self-hosted relay")} />
      <Pill text={t("免登录", "No sign-in")} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: relay()?.enabled ? colors.text : colors.faint }} />
        <Text testID="devices-relay-status" style={{ fontSize: 12, color: colors.muted }}>{status()}</Text>
      </View>
      <View style={{ flexDirection: "row", flexGrow: 1, justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
        <DeviceAction testID="devices-relay-configure" label={editing() ? t("取消", "Cancel") : relay()?.url ? t("编辑", "Edit") : t("配置", "Configure")}
          onPress={() => editor(!editing())} />
        <View testID="devices-relay-switch"><Toggle label={t("自建中继", "Self-hosted relay")} value={!!relay()?.enabled} onChange={toggle} /></View>
      </View>
    </View>
    <If when={relay()?.url} else={<Caption text={t("无需账号，填自己的中继地址即可跨网加密直连", "Connect across networks with your own relay, without an account.")} />}>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <Text style={{ fontFamily: mono, fontSize: 12.5, numberOfLines: 1, flexShrink: 1, color: colors.muted }}>{relay()?.url}</Text>
        <If when={relay()?.hasToken}><Icon name="lock" size={12} tint={colors.muted} /><Pill text={t("已配置令牌", "Token configured")} /></If>
      </View>
    </If>
    <If when={relay()?.error}><Caption error text={relay()?.error ?? ""} /></If>
    <If when={failed()}><Caption error text={t("没能保存中继配置，请稍后再试", "Could not save the relay configuration.")} /></If>
    <If when={editing()}><Appear><View style={{ marginTop: 6, borderTopWidth: 0.5, borderColor: colors.line, paddingTop: 12, gap: 8 }}>
      <Caption text={t("中继地址", "Relay URL")} />
      <Input {...inputLook()} autoFocus autoCapitalize="none" autoCorrect={false} testID="devices-relay-url-input"
        accessibilityLabel={t("中继地址", "Relay URL")} value={url()} placeholder="https://relay.example.com"
        onChange={({ value }) => { url.set(value); invalid.set(false); }} onSubmit={save} />
      <If when={invalid()}><Caption error text={t("请输入有效的 https:// 中继地址（仅本机或局域网允许 http://）", "Enter a valid HTTPS URL. HTTP is limited to local and private hosts.")} /></If>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <Caption text={t("访问令牌（可选）", "Access token (optional)")} />
        <If when={relay()?.hasToken && !clear()}><DeviceAction testID="devices-relay-token-clear" label={t("清除令牌", "Clear token")} onPress={() => { clear.set(true); token.set(""); }} /></If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Input {...inputLook({ style: { flex: 1, minWidth: 0 } })} testID="devices-relay-token-input" autoCorrect={false} autoCapitalize="none"
          accessibilityLabel={t("访问令牌", "Access token")} value={token()} masked={hidden()} placeholder={tokenHint()}
          onChange={({ value }) => { token.set(value); if (value) clear.set(false); }} onSubmit={save} />
        <Tool name={hidden() ? "eye" : "eye-off"} label={hidden() ? t("显示令牌", "Show token") : t("隐藏令牌", "Hide token")} onPress={() => hidden.set(!hidden())} />
      </View>
      <Caption text={t("支持 Docker 或 Cloudflare Worker 独立部署，不依赖 DSH Remote", "Deploy independently with Docker or Cloudflare Workers. DSH Remote is not required.")} />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
        <Button variant="ghost" label={t("取消", "Cancel")} onPress={() => editor(false)} />
        <Button label={t("保存", "Save")} onPress={save} />
      </View>
    </View></Appear></If>
  </View>;
}
