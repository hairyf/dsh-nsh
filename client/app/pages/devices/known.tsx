import { actionError } from "../../ui/action-error";
import { computed, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  Appear,
  Button,
  colors,
  Icon,
  inputLook,
  mono,
} from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { GatewayDevice } from "../../../shared/contracts/gateway";
import { Tool } from "../../features/sessions/controls";
import { translator } from "../layout";
import { parsePairLink, type GatewayController } from "./gateway";
import { Caption, DeviceAction, DeviceDialog, DeviceGlyph, Heading, pane, Pill } from "./parts";

type Props = { store: DshStore; controller: GatewayController };
const platforms: Record<string, string> = {
  android: "Android",
  ios: "iOS",
  ohos: "HarmonyOS",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

function deviceAbout(device: GatewayDevice, t: ReturnType<typeof translator>) {
  if (device.online) return (platforms[device.platform] ?? device.platform) || t("在线", "Online");
  const away = t("离线", "Offline");
  if (!device.lastSeen) return away;
  const min = Math.floor((Date.now() - device.lastSeen) / 60000);
  const hours = Math.floor(min / 60);
  const days = Math.floor(hours / 24);
  const ago =
    min < 1
      ? t("刚刚", "Just now")
      : min < 60
        ? t(`${min} 分钟前`, `${min}m ago`)
        : hours < 24
          ? t(`${hours} 小时前`, `${hours}h ago`)
          : t(`${days} 天前`, `${days}d ago`);
  return `${away} · ${ago}`;
}

export function KnownDevices(p: Props & { narrow: () => boolean; join: () => void }) {
  const t = translator(p.store);
  const { gateway, unavailable, run } = p.controller;
  // The host reports a generic tunnel path. Only name iroh when it is unambiguous.
  const irohOnly = () => {
    const state = gateway();
    const channels = state?.tunnels;
    if (!channels) return state?.tunnel?.mode === "iroh";
    return (
      channels.iroh.status === "ready" &&
      channels.custom.status !== "ready" &&
      channels.quick.status !== "ready"
    );
  };
  const devices = computed(() =>
    [...(gateway()?.devices ?? [])].sort(
      (a, b) => Number(b.online) - Number(a.online) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0),
    ),
  );
  const granting = signal("");
  const candidate = () => devices().find((d) => d.id === granting());
  const setAccess = async (id: string, enabled: boolean) => {
    if (await run("remote/gatewaySessionAccess", { id, enabled })) granting.set("");
    else
      p.store.showNotice(
        t("授权未更新", "Access not changed"),
        t("请确认本机运行时和内置网关均已启动。", "Check the local runtime and built-in gateway."),
        "error",
      );
  };
  const removing = signal("");
  const removal = () => devices().find((d) => d.id === removing());
  const remove = async () => {
    const device = removal();
    if (!device) return;
    if (await run("remote/gatewayForget", { id: device.id })) removing.set("");
    else
      p.store.showNotice(
        device.name,
        t("移除失败，请稍后重试。", "Removal failed. Try again later."),
        "error",
      );
  };
  return (
    <View testID="devices-list-card" style={pane()}>
      <View style={{ paddingHorizontal: 22, paddingTop: 20, paddingBottom: 16, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Heading text={t("已配对的设备", "Paired devices")} />
          <If when={devices().length > 0}>
            <Pill text={String(devices().length)} />
          </If>
          <View style={{ flexGrow: 1, alignItems: "flex-end" }}>
            <DeviceAction
              icon="link"
              label={t("加入另一台电脑", "Join another computer")}
              testID="devices-join"
              disabled={!gateway()}
              onPress={p.join}
            />
          </View>
        </View>
      </View>
      <View style={{ marginHorizontal: 22, height: 0.5, backgroundColor: colors.line }} />
      <If when={!devices().length}>
        <View
          testID="devices-empty"
          style={{
            height: p.narrow() ? 148 : 194,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 24,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 16 }}>
            <Icon name="mobile" size={26} tint={colors.muted} />
            <DeviceGlyph name="lan" size={16} tint={colors.faint} />
            <DeviceGlyph name="laptop" size={28} />
          </View>
          <Heading
            text={
              unavailable()
                ? t("设备列表不可用", "Device list unavailable")
                : gateway()
                  ? t("还没有设备", "No devices yet")
                  : t("正在连接…", "Connecting…")
            }
          />
          <View style={{ marginTop: 4 }}>
            <Caption
              center
              text={
                unavailable()
                  ? t("连接配对网关后查看设备", "Connect the gateway to view devices")
                  : t(
                      "手机扫码配对后，在这里授权会话",
                      "Allow session access here after pairing your phone.",
                    )
              }
            />
          </View>
        </View>
      </If>
      <If when={devices().length > 0}>
        <View style={{ padding: 8, paddingBottom: 10 }}>
          <Each of={devices()} key={(d) => d.id}>
            {(device) => (
              <Appear>
                <View
                  testID={`devices-row-${device().id}`}
                  onLongPress={() => removing.set(device().id)}
                  hoverStyle={{ backgroundColor: colors.raised }}
                  style={{
                    minHeight: 60,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    borderRadius: 14,
                  }}
                >
                  <View
                    style={{
                      width: 32,
                      height: 32,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <If
                      when={device().computer}
                      else={
                        <Icon
                          name="mobile"
                          size={20}
                          tint={device().online ? colors.text : colors.muted}
                        />
                      }
                    >
                      <DeviceGlyph
                        name="laptop"
                        size={20}
                        tint={device().online ? colors.text : colors.muted}
                      />
                    </If>
                    <View
                      style={{
                        position: "absolute",
                        bottom: 3,
                        right: 2,
                        width: 10,
                        height: 10,
                        borderRadius: 5,
                        borderWidth: 1.5,
                        borderColor: colors.surface,
                        backgroundColor: device().online ? colors.text : colors.track,
                      }}
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text
                      style={{ fontSize: 15, lineHeight: 20, numberOfLines: 1, color: colors.text }}
                    >
                      {device().name}
                    </Text>
                    <Text style={{ fontSize: 12, numberOfLines: 1, color: colors.muted }}>
                      {deviceAbout(device(), t)}
                    </Text>
                  </View>
                  <If when={device().online && device().path}>
                    <View style={{ flexDirection: "row", gap: 5, alignItems: "center" }}>
                      <If
                        when={device().path === "p2p" || (device().path === "tunnel" && irohOnly())}
                        else={
                          <DeviceGlyph name={device().path === "lan" ? "lan" : "relay"} size={13} />
                        }
                      >
                        <Icon name="link" size={13} tint={colors.muted} />
                      </If>
                      <Caption
                        text={
                          device().path === "lan"
                            ? t("局域网", "LAN")
                            : device().path === "p2p"
                              ? t("直连", "Direct")
                              : device().path === "tunnel"
                                ? irohOnly()
                                  ? "iroh"
                                  : t("隧道", "Tunnel")
                                : t("中转", "Relay")
                        }
                      />
                    </View>
                  </If>
                  <If when={!device().computer}>
                    <Button
                      size="small"
                      variant="secondary"
                      label={
                        device().sessionAccess
                          ? t("撤销授权", "Revoke")
                          : t("授权会话", "Allow sessions")
                      }
                      onPress={() =>
                        device().sessionAccess
                          ? setAccess(device().id, false)
                          : granting.set(device().id)
                      }
                    />
                  </If>
                  <Tool
                    name="minus"
                    testID={`devices-remove-${device().id}`}
                    label={t("移除", "Remove")}
                    onPress={() => removing.set(device().id)}
                  />
                </View>
              </Appear>
            )}
          </Each>
        </View>
      </If>
      <If when={candidate()}>
        <DeviceDialog
          alert
          title={t("允许此设备访问桌面？", "Allow desktop access?")}
          close={() => granting.set("")}
        >
          <Heading text={candidate()?.name ?? ""} />
          <Caption text={granting()} />
          <Caption
            text={t(
              "该设备将能读写当前配置的对话，并以你的身份使用模型、文件和工具。仅授权你信任的设备。停止本机运行时或退出后授权失效。",
              "This device can read and change chats and use your models, files and tools. Only allow a trusted device. Access ends when the local runtime or app stops.",
            )}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button variant="ghost" label={t("取消", "Cancel")} onPress={() => granting.set("")} />
            <Button
              label={t("允许访问", "Allow access")}
              onPress={() => setAccess(granting(), true)}
            />
          </View>
        </DeviceDialog>
      </If>
      <If when={removal()}>
        <DeviceDialog
          alert
          title={t(`移除「${removal()?.name}」？`, `Remove “${removal()?.name}”?`)}
          close={() => removing.set("")}
        >
          <Caption
            text={t(
              "会马上断开，再连要重新扫码",
              "It disconnects at once; scan again to reconnect.",
            )}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button variant="ghost" label={t("取消", "Cancel")} onPress={() => removing.set("")} />
            <Button variant="danger" label={t("移除", "Remove")} onPress={remove} />
          </View>
        </DeviceDialog>
      </If>
    </View>
  );
}

export function JoinDialog(p: Props & { close: () => void }) {
  const t = translator(p.store);
  const uri = signal("");
  const token = signal("");
  const auth = signal(false);
  const error = signal("");
  const join = async () => {
    const link = uri().trim();
    const parsed = parsePairLink(link);
    if (!parsed) {
      error.set(t("请输入有效的配对链接", "Enter a valid pairing link"));
      return;
    }
    if ("tunnel" in parsed && parsed.tunnel?.startsWith("iroh://")) {
      error.set(
        t(
          "iroh 配对码仅用于手机连接，电脑互联请使用局域网、中继或隧道链接。",
          "iroh pairing codes are for phones. Use a LAN, relay, or WSS/TCP tunnel link between computers.",
        ),
      );
      return;
    }
    if (auth() && !token().trim()) return;
    if (
      await p.controller.run("remote/gatewayJoin", {
        link,
        relayToken: auth() ? token().trim() : undefined,
      })
    ) {
      p.close();
      return;
    }
    if (parsed.relay && p.controller.failure() === "gateway/relay-auth") {
      error.set(auth() ? t("中继访问令牌无效，没能加入", "The relay token was rejected") : "");
      auth.set(true);
      token.set("");
    } else
      actionError(
        "join-host",
        t("没有加入，链接可能已失效", "Could not join. The link may have expired."),
        t,
      );
  };
  return (
    <DeviceDialog
      title={
        auth() ? t("中继访问令牌", "Relay token") : t("加入另一台电脑", "Join another computer")
      }
      close={p.close}
    >
      <If when={!auth()}>
        <Input
          {...inputLook({ style: { fontFamily: mono, fontSize: 14 } })}
          autoFocus
          value={uri()}
          testID="devices-join-link"
          placeholder={t("粘贴那台电脑的配对链接", "Paste that computer’s pairing link")}
          autoCorrect={false}
          autoCapitalize="none"
          onSubmit={join}
          onChange={({ value }) => {
            uri.set(value);
            error.set("");
          }}
        />
      </If>
      <If when={auth()}>
        <Caption
          text={t(
            "该链接指向的中继需要访问令牌，请输入后继续加入。",
            "Enter the relay’s access token to continue.",
          )}
        />
        <Input
          {...inputLook()}
          autoFocus
          masked
          value={token()}
          testID="devices-join-token"
          placeholder={t("输入中继访问令牌", "Relay token")}
          autoCorrect={false}
          autoCapitalize="none"
          onSubmit={join}
          onChange={({ value }) => {
            token.set(value);
            error.set("");
          }}
        />
      </If>
      <If when={error()}>
        <Caption error text={error()} />
      </If>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button variant="ghost" label={t("取消", "Cancel")} onPress={p.close} />
        <Button
          disabled={!(auth() ? token() : uri()).trim()}
          label={t("加入", "Join")}
          onPress={join}
        />
      </View>
    </DeviceDialog>
  );
}
