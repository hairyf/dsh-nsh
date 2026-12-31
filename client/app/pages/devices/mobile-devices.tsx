import { Slot } from "../../../inject/slots";
import { cleanup, safeArea, Scroll, signal, Text, View } from "nsh";
import { alpha, Button, colors, RoundButton } from "../../../components/gallery-ui/index";
import { computerSubtitle } from "../../utils/remote-issue";
import type { PairedComputer, RemoteHost } from "../../../shared/domain-types";
import {
  connectionActions,
  type MobileDeviceProps,
  type ConnectionActions,
} from "./connection-actions";
import { mutate, Remove } from "../layout";
import { LocalInstall } from "../local-install";
import { RemoteAccountCard } from "../remote-account";
import { ConnectionLayout } from "./connection-layout";
import { LanForm, PairForm } from "./connection-forms";
import { lanEndpoint } from "./lan";
import { Caption, DeviceAction, DeviceDialog, DeviceGlyph, Heading, pane, Pill } from "./parts";
import { HostEditor, SshHostsCard } from "./ssh-hosts";

function PairedComputersCard(p: {
  inline?: boolean;
  computers: () => PairedComputer[];
  busy: () => boolean;
  zh: () => boolean;
  onConnect: (c: PairedComputer) => void;
  onDisconnect: () => void;
  onForget: (c: PairedComputer) => void;
}) {
  const t = (zh: string, en: string) => (p.zh() ? zh : en);
  const removing = signal("");
  const selected = () => p.computers().find((c) => c.id === removing());
  const cancel = () => removing.set("");
  const forget = () => {
    const computer = selected();
    if (!computer || p.busy()) return;
    cancel();
    p.onForget(computer);
  };
  return (
    <If when={p.computers().length > 0}>
      <View
        testID="mobile-paired-computers"
        style={p.inline ? {} : { ...pane(), padding: 18, gap: 10 }}
      >
        <If when={!p.inline}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <DeviceGlyph name="laptop" size={18} tint={colors.text} />
            <Heading text={t("已配对的电脑", "Paired computers")} />
            <Pill text={String(p.computers().length)} />
          </View>
        </If>
        <Each of={p.computers()} key={(c) => c.id}>
          {(c) => (
            <View
              testID={`paired-computer-${c().id}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: p.inline ? 0 : 12,
                paddingVertical: 10,
                borderTopWidth: p.inline ? 0.5 : 0,
                borderColor: colors.line,
                borderRadius: p.inline ? 0 : 12,
                backgroundColor: p.inline
                  ? undefined
                  : alpha(colors.text, c().connected ? 0.06 : 0.03),
              }}
            >
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: c().connected ? colors.text : colors.faint,
                }}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  style={{ fontSize: 15, fontWeight: "600", color: colors.text, numberOfLines: 1 }}
                >
                  {c().name}
                </Text>
                <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                  {computerSubtitle(c(), !!c().connected, t)}
                </Text>
              </View>
              <If
                when={!!c().connected}
                else={
                  <Button
                    variant={p.inline ? "secondary" : "primary"}
                    disabled={p.busy()}
                    label={t("连接", "Connect")}
                    onPress={() => p.onConnect(c())}
                  />
                }
              >
                <Button
                  variant="secondary"
                  disabled={p.busy()}
                  label={t("断开", "Disconnect")}
                  onPress={p.onDisconnect}
                />
              </If>
              <RoundButton
                variant="secondary"
                icon="trash"
                size={p.inline ? 40 : 36}
                disabled={p.busy()}
                label={t("移除", "Remove")}
                onPress={() => removing.set(c().id)}
              />
            </View>
          )}
        </Each>
        <If when={selected()}>
          <DeviceDialog
            alert
            title={t(`移除「${selected()?.name}」？`, `Remove “${selected()?.name}”?`)}
            close={cancel}
          >
            <Caption
              text={t("移除后需要重新配对才能连接。", "Pair again to reconnect after removal.")}
            />
            <View style={{ flexDirection: "row", gap: 8, paddingTop: 4 }}>
              <Button flex={1} variant="secondary" label={t("取消", "Cancel")} onPress={cancel} />
              <Button
                flex={1}
                testID="mobile-forget-confirm"
                variant="danger"
                icon="trash"
                label={t("移除", "Remove")}
                disabled={p.busy()}
                onPress={forget}
              />
            </View>
          </DeviceDialog>
        </If>
      </View>
    </If>
  );
}

function ManagementPairForm(p: { actions: ConnectionActions }) {
  const { t, busy, endpoint, selectAddress } = p.actions;
  return (
    <View testID="mobile-management-pair" style={{ ...pane(), padding: 18, gap: 12 }}>
      <If when={!!endpoint()} else={<Heading text={t("连接电脑", "Connect to desktop")} />}>
        <Caption text={endpoint()} />
        <DeviceAction
          label={t("更改地址", "Change address")}
          onPress={() => selectAddress("")}
          disabled={busy()}
        />
      </If>
      <PairForm actions={p.actions} />
    </View>
  );
}

export function MobileDevices(p: MobileDeviceProps) {
  const actions = connectionActions(p);
  const {
    store,
    t,
    busy,
    method,
    choose,
    manual,
    computers,
    pairedOpen,
    hint,
    signedIn,
    lanHosts,
    selectAddress,
  } = actions;
  const zh = () => store.settings().lang === "zh-CN";
  const localInstallOpen = p.mobileConnection?.localSetupOpen ?? signal<false | "devices">(false);
  const sshDialog = signal(false);
  const selected = signal<RemoteHost | undefined>(undefined);
  const editHost = (host?: RemoteHost) => {
    selected.set(host);
    sshDialog.set(true);
  };
  const closeSsh = () => {
    sshDialog.set(false);
    selected.set(undefined);
  };

  if (p.onboarding) {
    return (
      <ConnectionLayout
        zh={zh()}
        method={method()}
        busy={busy()}
        choose={choose}
        onRunLocal={p.mobileConnection?.localAvailable ? p.onRunLocal : undefined}
      >
        <If
          when={p.mobileConnection?.mode()?.kind === "local" && !p.mobileConnection.localAvailable}
        >
          <Caption
            text={t(
              "此版本未包含本机运行环境，请连接电脑。",
              "This build has no local runtime. Connect to a computer to continue.",
            )}
          />
        </If>
        <If when={method() === "scan"}>
          <PairForm actions={actions} />
        </If>
        <If when={method() === "lan"}>
          <LanForm actions={actions} />
        </If>
        <If when={method() === "remote"}>
          <RemoteAccountCard
            store={store}
            inlineLogin
            onConnect={actions.connect}
            onDisconnect={actions.disconnect}
            connecting={busy}
            onSignedInChange={(value) => signedIn.set(value)}
          />
          <If when={signedIn()}>
            <Button
              size="large"
              testID="mobile-remote-pair"
              label={t("使用配对链接", "Use a pairing link")}
              disabled={busy()}
              onPress={() => {
                choose("scan");
                manual.set(true);
              }}
            />
          </If>
        </If>
        <If when={method() === "ssh"}>
          <SshHostsCard store={store} edit={editHost} onboarding />
        </If>
        <If when={!!hint()}>
          <Caption text={hint()} />
        </If>
        <If
          when={
            (method() === "scan" || method() === "remote" || !!actions.endpoint()) &&
            computers().length > 0
          }
        >
          <Button
            variant="ghost"
            testID="mobile-paired-toggle"
            disabled={busy()}
            label={
              pairedOpen()
                ? t("收起已配对的电脑", "Hide paired computers")
                : t(
                    `已配对的电脑 (${computers().length})`,
                    `Paired computers (${computers().length})`,
                  )
            }
            onPress={() => pairedOpen.set(!pairedOpen())}
          />
          <If when={pairedOpen()}>
            <PairedComputersCard
              inline
              computers={computers}
              busy={busy}
              zh={zh}
              onConnect={actions.connect}
              onDisconnect={actions.disconnect}
              onForget={actions.forget}
            />
          </If>
        </If>
      </ConnectionLayout>
    );
  }

  cleanup(() => localInstallOpen.set(false));
  return (
    <If
      when={!localInstallOpen()}
      else={
        <LocalInstall
          onStart={p.mobileConnection?.chooseLocal}
          onUninstall={p.mobileConnection?.uninstallLocal}
          onLeave={p.mobileConnection?.leaveLocalSetup}
          store={store}
          topInsetHandled={!!p.mobileConnection}
          onBack={
            localInstallOpen() === "sheet"
              ? () => p.navigate("chats")
              : () => localInstallOpen.set(false)
          }
          onSwitchRemote={() => localInstallOpen.set(false)}
          onDone={() => {
            localInstallOpen.set(false);
            p.navigate("chats");
          }}
        />
      }
    >
      <Scroll
        testID="app-devices-page"
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: colors.background }}
        contentStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: safeArea().bottom + 28,
        }}
      >
        <View style={{ gap: 14 }}>
          <ManagementPairForm actions={actions} />
          <If when={!!hint()}>
            <Caption text={hint()} />
          </If>
          <PairedComputersCard
            computers={computers}
            busy={busy}
            zh={zh}
            onConnect={actions.connect}
            onDisconnect={actions.disconnect}
            onForget={actions.forget}
          />
          <Slot name="settings.remoteConnection.content" store={store}>
            <RemoteAccountCard
              store={store}
              onConnect={actions.connect}
              onDisconnect={actions.disconnect}
              connecting={busy}
            />
          </Slot>
          <SshHostsCard store={store} edit={editHost} />
          <Slot name="settings.remoteConnection.extensions" store={store} />
          <If when={lanHosts().length > 0}>
            <View style={{ ...pane(), padding: 16, gap: 8 }}>
              <Heading text={t("已保存的局域网地址", "Saved LAN addresses")} />
              <Each of={lanHosts()} key={(host) => host.id}>
                {(host) => (
                  <View style={{ gap: 4 }}>
                    <DeviceAction
                      label={lanEndpoint(host().address, host().port)}
                      disabled={busy()}
                      onPress={() => selectAddress(lanEndpoint(host().address, host().port))}
                    />
                    <Remove
                      store={store}
                      remove={() => {
                        mutate(store, "remote/delete", { id: host().id });
                      }}
                    />
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={!!p.mobileConnection?.localAvailable}>
            <View
              style={{
                ...pane(),
                padding: 16,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                  {t("或者在手机本地运行", "Or run locally on this device")}
                </Text>
                <Caption
                  text={t(
                    "无需电脑，在这台手机上运行 DSH",
                    "Run DSH on this phone without a computer",
                  )}
                />
              </View>
              <Button
                variant="secondary"
                testID="mobile-devices-switch-local"
                disabled={busy()}
                onPress={() => localInstallOpen.set("devices")}
                label={t("本机运行", "Use local")}
              />
            </View>
          </If>
          <If when={sshDialog()}>
            <HostEditor store={store} initial={selected()} close={closeSsh} />
          </If>
        </View>
      </Scroll>
    </If>
  );
}
