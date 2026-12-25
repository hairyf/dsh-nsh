import { Scroll, signal, Text, View } from "nsh";
import { Button, colors, Icon, Press } from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import type { RemoteHost, RpcResult } from "../../../../shared/domain-types";
import { Tool } from "../../ui/sidebar/controls";
import { Actions, Field, mutate, Remove, Save, translator } from "../layout";
import { Caption, DeviceAction, DeviceDialog, Heading, pane, Pill } from "./parts";

export function SshHostsCard(p: { store: DshStore; edit: (host?: RemoteHost) => void }) {
  const t = translator(p.store);
  const hosts = () => p.store.remoteHosts().filter(h => h.kind === "ssh");
  return <View testID="devices-ssh-card" style={{ ...pane(), paddingLeft: 22, paddingRight: 20, paddingVertical: 16, marginTop: 14 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
      <Icon name="terminal" size={17} tint={colors.muted} />
      <Heading text={t("SSH 主机", "SSH hosts")} />
      <If when={hosts().length > 0}><Pill text={String(hosts().length)} /></If>
      <View style={{ flex: 1 }} />
      <DeviceAction label={t("添加", "Add")} testID="devices-ssh-add" onPress={() => p.edit()} />
    </View>
    <If when={!hosts().length}><View style={{ marginTop: 5 }}>
      <Caption text={t("直连自有服务器，无需中继，也可免装 DSH", "Connect directly to a server, without a relay or a DSH installation.")} />
    </View></If>
    <Each of={hosts()} key={h => h.id}>{host => (
      <Press accessibilityLabel={host().name} onPress={() => p.edit(host())} hoverStyle={{ backgroundColor: colors.raised }}
        style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, paddingHorizontal: 7, borderRadius: 12 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: host().connected ? colors.text : colors.track }} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: colors.text, fontSize: 14, numberOfLines: 1 }}>{host().name}</Text>
          <Text style={{ color: colors.muted, fontFamily: "monospace", fontSize: 12, numberOfLines: 1 }}>
            {`${host().username ? `${host().username}@` : ""}${host().address}:${host().port}`}
          </Text>
        </View>
        <If when={host().connected}><Pill text={t("已连接", "Connected")} /></If>
        <Tool name="compose" label={t("编辑", "Edit")} onPress={() => p.edit(host())} />
      </Press>
    )}</Each>
  </View>;
}

export function HostEditor(p: { store: DshStore; initial?: RemoteHost; close: () => void }) {
  const t = translator(p.store);
  const { initial } = p;
  const name = signal(initial?.name ?? "");
  const address = signal(initial?.address ?? "");
  const port = signal(String(initial?.port ?? 22));
  const username = signal(initial?.username ?? "");
  const probe = signal<RpcResult<"remote/probe"> | null>(null);
  const failed = signal(false);
  const validPort = () => /^\d+$/.test(port()) && Number(port()) > 0 && Number(port()) <= 65535;
  const validTarget = (value: string) => !/^-|[\s@\p{Cc}]/u.test(value.trim());
  const validAddress = () => !!address().trim() && validTarget(address());
  const validUser = () => validTarget(username());
  const sameEndpoint = () => address().trim() === initial?.address && Number(port()) === initial?.port;
  const unchanged = () => sameEndpoint() && username().trim() === (initial?.username ?? "");
  const valid = () => !!name().trim() && validAddress() && validUser() && validPort();
  const save = () => {
    if (!valid()) return;
    if (mutate(p.store, "remote/save", { id: initial?.id, name: name().trim(), kind: "ssh", address: address().trim(),
      port: Number(port()), username: username().trim() || null, fingerprint: sameEndpoint() ? initial?.fingerprint : null,
      hasDsh: unchanged() && (probe()?.hasDsh ?? initial?.hasDsh ?? false) })) p.close();
    else failed.set(true);
  };
  const test = () => {
    if (!initial || !unchanged() || !valid()) return;
    const result = p.store.call<RpcResult<"remote/probe">>("remote/probe", { id: initial.id });
    failed.set(result === null);
    probe.set(result);
  };
  return <DeviceDialog title={initial ? t("编辑 SSH 主机", "Edit SSH host") : t("添加 SSH 主机", "Add SSH host")} close={p.close}>
    <Scroll keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentStyle={{ gap: 10, padding: 2 }}>
      <Field label={t("名称", "Name")} testID="devices-ssh-name" value={name()} change={v => name.set(v)} />
      <Field label={t("主机名或 IP", "Host or IP")} testID="devices-ssh-address" value={address()} change={v => address.set(v)} />
      <If when={address() && !validAddress()}><Caption error text={t("请输入主机名或 IP 地址", "Enter a host name or IP address")} /></If>
      <Field label={t("SSH 端口", "SSH port")} testID="devices-ssh-port" value={port()} change={v => port.set(v)} />
      <If when={!validPort()}><Caption error text={t("请输入 1 至 65535 之间的端口号。", "Enter a port from 1 to 65535.")} /></If>
      <Field label={t("用户名", "Username")} testID="devices-ssh-user" value={username()} change={v => username.set(v)} />
      <If when={!validUser()}><Caption error text={t("请输入有效的用户名", "Enter a valid username")} /></If>
      <If when={sameEndpoint() && initial?.fingerprint}><Caption text={`${t("指纹", "Fingerprint")} · ${initial?.fingerprint}`} /></If>
      <If when={initial}>
        <Actions>
          <Button variant="secondary" disabled={!unchanged() || !valid()} label={t("检测连接", "Test connection")} onPress={test} />
          <Remove store={p.store} remove={() => { if (mutate(p.store, "remote/delete", { id: initial?.id })) p.close(); else failed.set(true); }} />
        </Actions>
        <If when={unchanged() && probe()}><Caption text={probe()?.detail ?? ""} /></If>
      </If>
      <If when={failed()}><Caption error text={p.store.notice()?.detail ?? t("操作失败，请重试", "Operation failed. Retry.")} /></If>
    </Scroll>
    <Save store={p.store} valid={valid()} save={save} cancel={p.close} />
  </DeviceDialog>;
}
