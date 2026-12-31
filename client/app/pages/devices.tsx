import { batch, cleanup, platform, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { colors, Icon, inputLook, mono, Press } from "../../components/gallery-ui/index";
import type { DshStore } from "../../shared/app-store";
import type { RemoteAccountHost } from "../../shared/contracts/remote-account";
import type { RpcResult } from "../../shared/contracts/rpc";
import { remoteAdvice, remoteIssue } from "../utils/remote-issue";
import type { RemoteHost } from "../../shared/domain-types";
import type { MobileConnection } from "../utils/mobile-connection";
import { Glyph } from "../features/sessions/controls";
import { observeGateway, type GatewayController } from "./devices/gateway";
import { JoinDialog, KnownDevices } from "./devices/known";
import { MobileDevices } from "./devices/mobile-devices";
import { GatewayPairCard } from "./devices/pair-card";
import { Caption, DeviceAction, Heading, pane } from "./devices/parts";
import { RelayCard } from "./devices/relay-card";
import { HostEditor, SshHostsCard } from "./devices/ssh-hosts";
import { type PageProps, translator } from "./layout";
import { RemoteAccountCard } from "./remote-account";

export { GatewayPairCard };

function ComputerName(p: { store: DshStore; controller: GatewayController }) {
  const t = translator(p.store);
  const current = () => p.controller.gateway()?.name ?? "";
  const editing = signal(false);
  const draft = signal("");
  const edit = () => {
    draft.set(current());
    editing.set(true);
  };
  const save = async () => {
    if (!editing()) return;
    editing.set(false);
    const name = draft().trim();
    if (name && name !== current() && !(await p.controller.run("remote/gatewayRename", { name }))) {
      p.store.showNotice(
        t("给这台电脑改名", "Rename this computer"),
        t("未能更改电脑名，请重试。", "Could not rename this computer."),
        "error",
      );
    }
  };
  return (
    <If
      when={editing()}
      else={
        <Press
          accessibilityLabel={t("给这台电脑改名", "Rename this computer")}
          onPress={edit}
          hoverStyle={{ backgroundColor: colors.well }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingLeft: 9,
            paddingRight: 8,
            paddingVertical: 4,
            borderRadius: 8,
            backgroundColor: colors.surface,
            maxWidth: "100%",
          }}
        >
          <Text
            style={{
              color: colors.text,
              fontSize: 14,
              fontWeight: "500",
              numberOfLines: 1,
              flexShrink: 1,
            }}
          >
            {current()}
          </Text>
          <Glyph name="compose" size={13} />
        </Press>
      }
    >
      <Input
        autoFocus
        selectTextOnFocus
        maxLength={40}
        testID="devices-computer-name"
        value={draft()}
        placeholder={t("电脑名", "Computer name")}
        onBlur={save}
        onSubmit={save}
        onChange={({ value }) => draft.set(value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.isComposing) editing.set(false);
        }}
        {...inputLook({ style: { width: 220, maxWidth: "100%", height: 30 } })}
      />
    </If>
  );
}

export function Devices(
  p: PageProps & { mobileConnection?: MobileConnection; onboarding?: boolean },
) {
  if (!platform.desktop) return <MobileDevices {...p} />;
  const { store } = p;
  const t = translator(store);
  const controller = observeGateway(store);
  const { gateway } = controller;
  const connecting = signal(false);
  const remote = signal(
    store.pairedComputers().find((c) => c.connected && c.id.startsWith("remote-"))?.id,
  );
  let ticket: string | undefined;
  let disposed = false;
  cleanup(() => {
    disposed = true;
    if (ticket && store.request<boolean>("mobile/cancelSwitch", { ticket })) ticket = undefined;
  });
  async function connect(host: RemoteAccountHost) {
    if (disposed || connecting() || store.starting()) return;
    const origin = store.deviceScope();
    connecting.set(true);
    try {
      ticket = store.request<string>("mobile/beginSwitch");
      const { computer, status } = await store.requestAsync<RpcResult<"remote/accountConnect">>(
        "mobile/switch",
        {
          ticket,
          deviceId: host.deviceId,
          membershipId: host.membershipId,
          deviceName: gateway()?.name || "DSH NSH",
        },
      );
      if (!ticket || store.deviceScope() !== origin) return;
      if (!status.connected || !computer.connected || computer.id !== "remote-" + host.deviceId)
        throw Error("Unexpected remote computer");
      batch(() => {
        remote.set(computer.id);
        store.runtime.set(status);
        store.activateDevice(computer.id);
        store.starting.set(false);
        store.refreshBootstrap(true);
      });
      if (!disposed) store.showNotice(t("已连接", "Connected"), computer.name, "success");
    } catch (error) {
      if (disposed || store.deviceScope() !== origin) return;
      const issue = remoteIssue(String(error));
      store.showNotice(
        t("连接失败", "Connection failed"),
        issue === "approval"
          ? t(
              "请在对方电脑的「设备」页授权会话后重试。",
              "Allow session access in Devices on the other computer, then retry.",
            )
          : remoteAdvice(issue, t),
        "error",
      );
    } finally {
      ticket = undefined;
      connecting.set(false);
    }
  }
  async function returnLocal() {
    if (!remote() || connecting() || disposed) return;
    connecting.set(true);
    try {
      const status = await store.requestAsync<RpcResult<"remote/disconnectComputer">>(
        "remote/disconnectComputer",
        {},
      );
      batch(() => {
        remote.set(undefined);
        store.runtime.set(status);
        store.activateDevice(null);
        store.refreshBootstrap();
        store.ensureRuntime();
      });
    } catch {
      if (!disposed)
        store.showNotice(
          t("无法返回本机", "Could not return to this computer"),
          t("请重试。", "Please retry."),
          "error",
        );
    } finally {
      connecting.set(false);
    }
  }
  const width = signal(p.compact ? 390 : 960);
  const side = () => width() >= 760;
  const narrow = () => !side();
  const dialog = signal<"join" | "ssh" | null>(null);
  const selected = signal<RemoteHost | undefined>(undefined);
  const edit = (host?: RemoteHost) => {
    selected.set(host);
    dialog.set("ssh");
  };
  const close = () => {
    dialog.set(null);
    selected.set(undefined);
  };
  const address = () => gateway()?.listening && gateway()?.addresses[0];
  const firewall = () => gateway()?.firewall;
  return (
    <Scroll
      testID="app-devices-page"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.background }}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 1048,
          alignSelf: "center",
          paddingHorizontal: 24,
          paddingVertical: 36,
        }}
      >
        <Text
          style={{
            fontSize: 30,
            lineHeight: 38,
            fontWeight: "600",
            letterSpacing: -0.6,
            color: colors.text,
          }}
        >
          {t("设备", "Devices")}
        </Text>
        <View
          style={{
            marginTop: 6,
            minHeight: 30,
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 10,
          }}
        >
          <If
            when={gateway()}
            else={
              <Caption
                text={
                  controller.unavailable()
                    ? t("本机配对尚未启用", "Local pairing unavailable")
                    : t("正在连接…", "Connecting…")
                }
              />
            }
          >
            <ComputerName store={store} controller={controller} />
            <If when={address()}>
              <Text
                style={{ fontFamily: mono, fontSize: 12, color: colors.muted }}
              >{`·  ${address()}`}</Text>
            </If>
          </If>
        </View>
        <View style={{ marginTop: 20, marginBottom: 8 }}>
          <If when={firewall() === "blocked" || firewall() === "missing"}>
            <View
              testID="devices-firewall-notice"
              style={{
                ...pane(),
                padding: 16,
                flexDirection: "row",
                gap: 12,
                alignItems: "center",
              }}
            >
              <Icon name="lock" tint={colors.muted} size={18} />
              <View style={{ flex: 1, gap: 4 }}>
                <Heading
                  text={
                    firewall() === "blocked"
                      ? t("Windows 防火墙正在阻止连接", "Windows Firewall is blocking connections")
                      : t("允许局域网访问", "Allow access on your local network")
                  }
                />
                <Caption
                  text={t(
                    "请检查 Windows 防火墙的专用网络设置，允许手机通过同一 Wi-Fi 连接本机。",
                    "Check private network access in Windows Firewall so phones can reach this computer over Wi-Fi.",
                  )}
                />
              </View>
            </View>
          </If>
        </View>
        <View
          style={{
            flexDirection: side() ? "row" : "column",
            gap: side() ? (width() >= 860 ? 28 : 20) : 24,
          }}
        >
          <View
            style={{
              width: side() ? 344 : "100%",
              maxWidth: side() ? 344 : 420,
              alignSelf: side() ? "flex-start" : "center",
            }}
          >
            <GatewayPairCard store={store} controller={controller} />
          </View>
          <View style={{ flex: side() ? 1 : undefined, minWidth: 0 }}>
            <KnownDevices
              store={store}
              controller={controller}
              narrow={narrow}
              join={() => dialog.set("join")}
            />
            <SshHostsCard store={store} edit={edit} />
            <View style={{ marginLeft: 4, marginTop: 22, marginBottom: 10 }}>
              <Caption text={t("更多连接方式", "More ways to connect")} />
            </View>
            <If when={gateway()?.relay}>
              <View style={{ marginBottom: 14 }}>
                <RelayCard store={store} controller={controller} />
              </View>
            </If>
            <If when={remote()}>
              <DeviceAction
                testID="devices-remote-local"
                label={t("返回本机", "Return to this computer")}
                disabled={connecting()}
                onPress={returnLocal}
              />
            </If>
            <RemoteAccountCard
              store={store}
              onConnect={connect}
              connecting={connecting}
              onRemoved={(id) => {
                if (remote() === "remote-" + id) void returnLocal();
              }}
              onSignedInChange={(signedIn) => {
                if (!signedIn && remote()) void returnLocal();
                if (signedIn && controller.unavailable()) void controller.retry();
              }}
            />
          </View>
        </View>
      </View>
      <If when={dialog() === "join"}>
        <JoinDialog store={store} controller={controller} close={close} />
      </If>
      <If when={dialog() === "ssh"}>
        <HostEditor store={store} initial={selected()} close={close} />
      </If>
    </Scroll>
  );
}
