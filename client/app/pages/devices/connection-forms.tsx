import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  Button,
  colors,
  inputLook,
  RoundButton,
} from "../../../components/gallery-ui/index";
import { mutate } from "../layout";
import { actionError } from "../../ui/action-error";
import type { ConnectionActions } from "./connection-actions";
import { ConnectionField } from "./connection-field";
import { formatIrohId, parsePairLink } from "./gateway";
import { lanEndpoint } from "./lan";
import { Caption, DeviceDialog, Heading } from "./parts";

type FormProps = { actions: ConnectionActions };

export function RelayTokenDialog(p: FormProps) {
  const { t, relayAuth, busy } = p.actions;
  const token = signal("");
  const close = () => {
    token.set("");
    relayAuth.set(null);
  };
  const submit = () => {
    const value = token().trim();
    if (!value || busy()) return;
    const request = relayAuth();
    close();
    request?.retry(value);
  };
  return (
    <DeviceDialog title={t("中继访问令牌", "Relay token")} close={close}>
      <Caption text={relayAuth()?.url ?? ""} />
      <Input
        {...inputLook()}
        testID="mobile-relay-token"
        autoFocus
        masked
        autoCorrect={false}
        autoCapitalize="none"
        value={token()}
        placeholder={t("输入中继访问令牌", "Enter the relay token")}
        onChange={({ value }) => token.set(value)}
        onSubmit={submit}
      />
      <If when={relayAuth()?.rejected && !token()}>
        <Caption error text={t("中继访问令牌无效，请重试。", "Relay token rejected. Try again.")} />
      </If>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button flex={1} variant="secondary" label={t("取消", "Cancel")} onPress={close} />
        <Button
          flex={1}
          testID="mobile-relay-submit"
          label={t("连接", "Connect")}
          disabled={!token().trim() || busy()}
          onPress={submit}
        />
      </View>
    </DeviceDialog>
  );
}

function AddressOrLink(p: FormProps & { lan?: boolean }) {
  const { t, busy, address, addressError, pairDraft, linkError, hint, continueLan, submit } =
    p.actions;
  const draft = p.lan ? address : pairDraft();
  const error = p.lan ? addressError : linkError;
  const send = p.lan ? continueLan : submit;
  const target = () => {
    if (p.lan) return "";
    const parsed = parsePairLink(draft());
    return parsed && "tunnel" in parsed ? parsed.tunnel : "";
  };
  const targetLabel = () => {
    const endpoint = target();
    if (!endpoint) return "";
    if (endpoint.startsWith("iroh://")) return `iroh · ${formatIrohId(endpoint)}`;
    return t("隧道 · ", "Tunnel · ") + new URL(endpoint).host;
  };
  const label = () => (p.lan ? t("局域网地址", "LAN address") : t("配对链接", "Pairing link"));
  return (
    <View testID="mobile-pair-card" style={{ gap: 12 }}>
      <ConnectionField label={label()} error={error()}>
        <Input
          {...inputLook({ style: { height: 44 } })}
          testID="mobile-pair-input"
          accessibilityLabel={label()}
          autoCorrect={false}
          autoCapitalize="none"
          value={draft()}
          placeholder={
            p.lan
              ? "192.168.5.8:61868"
              : t("粘贴电脑「设备」页的链接", "Paste the link from Devices on your computer")
          }
          onChange={({ value }) => {
            draft.set(value);
            error.set("");
            hint.set("");
          }}
          onSubmit={send}
        />
      </ConnectionField>
      <If when={targetLabel()}>
        <Caption text={targetLabel()} />
      </If>
      <Button
        size="large"
        testID="mobile-pair-submit"
        busy={busy()}
        disabled={!draft().trim()}
        label={p.lan ? t("继续", "Continue") : t("配对并连接", "Pair and connect")}
        onPress={send}
      />
    </View>
  );
}

export function PairForm(p: FormProps) {
  const { t, busy, manual, scanError, scan } = p.actions;
  return (
    <>
      <If
        when={manual()}
        else={
          <>
            <Button
              testID="mobile-scan-submit"
              size="large"
              busy={busy()}
              label={t("扫码连接", "Scan QR code")}
              onPress={scan}
            />
            <If when={!!scanError()}>
              <Caption center error text={scanError()} />
            </If>
          </>
        }
      >
        <AddressOrLink actions={p.actions} />
      </If>
      <Button
        variant="secondary"
        size="large"
        testID="mobile-pair-toggle"
        disabled={busy()}
        onPress={() => manual.set(!manual())}
        label={manual() ? t("返回扫码", "Back to scan") : t("使用配对链接", "Use a pairing link")}
      />
      <If when={!p.actions.endpoint() && !manual() && !scanError() && !p.actions.hint()}>
        <Caption
          center
          text={t(
            "扫描电脑「设备」页的局域网、iroh 或隧道二维码",
            "Scan a LAN, iroh, or tunnel code from Devices on your computer.",
          )}
        />
      </If>
    </>
  );
}

export function LanForm(p: FormProps) {
  const { t, busy, endpoint, selectAddress, choose, lanHosts, store } = p.actions;
  const removing = signal("");
  const selected = () => lanHosts().find((h) => h.id === removing());
  const cancel = () => removing.set("");
  const remove = () => {
    const host = selected();
    if (!host || busy()) return;
    cancel();
    if (!mutate(store, "remote/delete", { id: host.id })) {
      actionError(
        "delete-host",
        t("无法移除地址，请重试。", "Could not remove address. Try again."),
        t,
      );
    }
  };
  return (
    <If
      when={!!endpoint()}
      else={
        <>
          <AddressOrLink actions={p.actions} lan />
          <If
            when={lanHosts().length > 0}
            else={
              <Caption
                center
                text={t(
                  "在同一网络下，输入电脑的地址和端口。",
                  "Enter the computer’s address and port on this network.",
                )}
              />
            }
          >
            <View testID="mobile-lan-saved" style={{ gap: 6, paddingTop: 8 }}>
              <Heading text={t("已保存的局域网地址", "Saved LAN addresses")} />
              <Each of={lanHosts()} key={(host) => host.id}>
                {(host) => {
                  const target = () => lanEndpoint(host().address, host().port);
                  return (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        borderTopWidth: 0.5,
                        borderColor: colors.line,
                        paddingVertical: 6,
                      }}
                    >
                      <Button
                        testID={`mobile-lan-saved-${host().id}`}
                        variant="ghost"
                        flex={1}
                        disabled={busy()}
                        label={target()}
                        onPress={() => selectAddress(target())}
                      />
                      <View testID={`mobile-lan-remove-${host().id}`}>
                        <RoundButton
                          icon="trash"
                          size={40}
                          variant="secondary"
                          disabled={busy()}
                          label={t("移除地址", "Remove address")}
                          onPress={() => removing.set(host().id)}
                        />
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
            <If when={!!selected()}>
              <DeviceDialog
                alert
                title={t("移除已保存的地址？", "Remove saved address?")}
                close={cancel}
              >
                <Caption
                  text={selected() ? lanEndpoint(selected()!.address, selected()!.port) : ""}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    flex={1}
                    variant="secondary"
                    label={t("取消", "Cancel")}
                    onPress={cancel}
                  />
                  <Button
                    flex={1}
                    variant="danger"
                    testID="mobile-lan-remove-confirm"
                    label={t("移除", "Remove")}
                    onPress={remove}
                  />
                </View>
              </DeviceDialog>
            </If>
          </If>
        </>
      }
    >
      <View
        testID="mobile-lan-target"
        style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <Text style={{ flex: 1, fontSize: 14, fontWeight: "600", color: colors.text }}>
          {endpoint()}
        </Text>
        <Button
          testID="mobile-lan-change"
          variant="ghost"
          label={t("更改地址", "Change address")}
          onPress={() => choose("lan")}
          disabled={busy()}
        />
      </View>
      <PairForm actions={p.actions} />
    </If>
  );
}
