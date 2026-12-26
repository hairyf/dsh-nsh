import { cleanup, type InputRef, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button, colors, Icon, inputLook, Press } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { RemoteHost, RpcResult } from "../../../shared/domain-types";
import { Tool } from "../../features/sessions/controls";
import { Actions, Field, mutate, Remove, Save, translator } from "../layout";
import { ConnectionField } from "./connection-field";
import { Caption, DeviceAction, DeviceDialog, Heading, pane, Pill } from "./parts";

type HostListProps = { hosts: () => RemoteHost[]; store: DshStore; edit: (host?: RemoteHost) => void; onboarding?: boolean };

function HostRows(p: HostListProps) {
  const t = translator(p.store);
  return <Each of={p.hosts()} key={h => h.id}>{host => (
    <Press testID={`devices-ssh-host-${host().id}`} accessibilityLabel={p.onboarding ? t(`编辑 ${host().name}`, `Edit ${host().name}`) : host().name}
      onPress={() => p.edit(host())} hoverStyle={{ backgroundColor: colors.raised }}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, ...(p.onboarding
        ? { paddingVertical: 10, borderBottomWidth: 0.5, borderColor: colors.line }
        : { paddingVertical: 5, borderRadius: 14 }) }}>
      <If when={!p.onboarding}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: host().connected ? colors.text : colors.track }} />
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: colors.text, fontSize: 14, numberOfLines: 1 }}>{host().name}</Text>
        <Text style={{ color: colors.muted, fontFamily: "monospace", fontSize: 12, numberOfLines: 1 }}>
          {`${host().username ? `${host().username}@` : ""}${host().address}:${host().port}`}
        </Text>
      </View>
      <If when={host().connected}><Pill text={t("可访问", "Reachable")} /></If>
      <If when={p.onboarding} else={<Tool name="compose" label={t("编辑", "Edit")} onPress={() => p.edit(host())} />}>
        <Caption text={t("编辑", "Edit")} />
      </If>
    </Press>
  )}</Each>;
}

function SshSetup(p: { store: DshStore; hosts: () => RemoteHost[] }) {
  const t = translator(p.store);
  const editing = signal<{ host?: RemoteHost } | null>(null);
  const close = () => editing.set(null);
  // Keep the first-host form separate: deleting the last host must discard the old editor and its probe.
  return <If when={p.hosts().length > 0} else={<HostEditor store={p.store} inline close={close} />}>
    <If when={editing()} else={
      <View testID="mobile-ssh-list" style={{ gap: 12 }}>
        <View><HostRows store={p.store} hosts={p.hosts} edit={host => editing.set({ host })} onboarding /></View>
        <Button testID="devices-ssh-add" size="large" label={t("添加主机", "Add host")} onPress={() => editing.set({})} />
      </View>
    }>
      <HostEditor store={p.store} inline initial={editing()?.host} close={close} canCancel />
    </If>
  </If>;
}

export function SshHostsCard(p: { store: DshStore; edit: (host?: RemoteHost) => void; onboarding?: boolean }) {
  const t = translator(p.store);
  const hosts = () => p.store.remoteHosts().filter(h => h.kind === "ssh");
  if (p.onboarding) return <SshSetup store={p.store} hosts={hosts} />;
  return <View testID="devices-ssh-card" style={{ ...pane(), paddingLeft: 22, paddingRight: 20, paddingVertical: 16, marginTop: 14 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
      <Icon name="terminal" size={17} tint={colors.muted} />
      <Heading text={t("SSH 主机", "SSH hosts")} />
      <If when={hosts().length > 0}><Pill text={String(hosts().length)} /></If>
      <View style={{ flex: 1 }} />
      <DeviceAction label={t("添加", "Add")} testID="devices-ssh-add" onPress={() => p.edit()} />
    </View>
    <If when={!hosts().length}><View style={{ marginTop: 6 }}>
      <Caption text={t("保存 SSH 主机并检测可用性。检测不会启动会话。", "Save an SSH host and test its availability. Testing does not start a session.")} />
    </View></If>
    <If when={hosts().length > 0}>
      <View style={{ marginTop: 12, height: 0.5, backgroundColor: colors.line, marginBottom: 6 }} />
    </If>
    <HostRows store={p.store} hosts={hosts} edit={p.edit} />
  </View>;
}

function HostField(p: {
  inline?: boolean; testID: string; label: string; value: string; change: (value: string) => void;
  hint?: string; error?: string; numeric?: boolean; inputRef?: (ref?: InputRef) => void; submit: () => void; last?: boolean;
}) {
  if (!p.inline) return <Field testID={p.testID} label={p.label} value={p.value} change={p.change} />;
  return <ConnectionField label={p.label} error={p.error}>
    <Input testID={p.testID} accessibilityLabel={p.label} value={p.value} placeholder={p.hint}
      autoCorrect={false} autoCapitalize="none" keyboardType={p.numeric ? "number-pad" : "default"}
      ref={p.inputRef} returnKeyType={p.last ? "done" : "next"} onSubmit={p.submit}
      onChange={({ value }) => p.change(value)} {...inputLook({ style: { height: 44 } })} />
  </ConnectionField>;
}

export function HostEditor(p: { store: DshStore; initial?: RemoteHost; close: () => void; inline?: boolean; canCancel?: boolean }) {
  const t = translator(p.store);
  const { initial, inline } = p;
  const name = signal(initial?.name ?? "");
  const address = signal(initial?.address ?? "");
  const port = signal(String(initial?.port ?? 22));
  const username = signal(initial?.username ?? "");
  const probe = signal<RpcResult<"remote/probe"> | null>(null);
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
  };
  const probing = signal(false);
  let disposed = false;
  cleanup(() => { disposed = true; });
  const test = async () => {
    if (!initial || !unchanged() || !valid() || probing()) return;
    probing.set(true);
    probe.set(null);
    const result = await p.store.callAsync<RpcResult<"remote/probe">>("remote/probe", { id: initial.id });
    if (disposed) return;
    probing.set(false);
    if (!unchanged()) return;
    probe.set(result);
  };

  let portRef: InputRef | undefined, userRef: InputRef | undefined, nameRef: InputRef | undefined;
  const addressError = () => address() && !validAddress() ? t("请输入主机名或 IP 地址", "Enter a host name or IP address") : undefined;
  const portError = () => !validPort() ? t("请输入 1 至 65535 之间的端口号。", "Enter a port from 1 to 65535.") : undefined;
  const userError = () => !validUser() ? t("请输入有效的用户名", "Enter a valid username") : undefined;
  const Address = () => <HostField inline={inline} testID="devices-ssh-address" label={t("主机名或 IP", "Host or IP")}
    hint="192.168.1.10" value={address()} change={v => address.set(v)} submit={() => portRef?.focus()} />;
  const Port = () => <HostField inline={inline} testID="devices-ssh-port" label={inline ? t("端口", "Port") : t("SSH 端口", "SSH port")}
    numeric value={port()} change={v => port.set(v)} inputRef={ref => { portRef = ref; }} submit={() => userRef?.focus()} />;
  const User = () => <HostField inline={inline} testID="devices-ssh-user" label={inline ? t("用户名（可选）", "Username (optional)") : t("用户名", "Username")}
    hint="alex" value={username()} change={v => username.set(v)} inputRef={ref => { userRef = ref; }} submit={() => nameRef?.focus()} error={userError()} />;
  const Name = () => <HostField inline={inline} testID="devices-ssh-name" label={t("名称", "Name")}
    hint={t("工作电脑", "Work computer")} value={name()} change={v => name.set(v)} inputRef={ref => { nameRef = ref; }} submit={save} last />;
  const Fingerprint = () => <If when={sameEndpoint() && initial?.fingerprint}>
    <Caption text={`${t("指纹", "Fingerprint")} · ${initial?.fingerprint}`} />
  </If>;
  const TestConnection = () => <Button testID="devices-ssh-probe" variant="secondary" size={inline ? "large" : undefined}
    busy={probing()} disabled={!unchanged() || !valid()} label={t("检测连接", "Test connection")} onPress={test} />;
  const Result = () => <If when={unchanged() && probe()}><Caption text={probe()?.detail ?? ""} /></If>;
  const RemoveHost = () => <Remove store={p.store} remove={() => {
    if (initial && mutate(p.store, "remote/delete", { id: initial.id })) p.close();
  }} />;

  if (inline) return <View testID="mobile-ssh-form" style={{ gap: 12 }}>
    <View style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}><Address /></View>
      <View style={{ width: 84 }}><Port /></View>
    </View>
    <If when={addressError()}><Caption error text={addressError()!} /></If>
    <If when={portError()}><Caption error text={portError()!} /></If>
    <User />
    <Name />
    <Fingerprint />
    <Button testID="mobile-ssh-save" size="large" label={t("保存主机", "Save host")} disabled={!valid()} onPress={save} />
    <If when={initial}>
      <TestConnection />
      <Result />
    </If>
    <If when={p.canCancel}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
        <Button testID="mobile-ssh-cancel" variant="ghost" label={t("取消", "Cancel")} onPress={p.close} />
        <If when={initial}><RemoveHost /></If>
      </View>
    </If>
  </View>;
  return <DeviceDialog title={initial ? t("编辑 SSH 主机", "Edit SSH host") : t("添加 SSH 主机", "Add SSH host")} close={p.close}>
    <Scroll keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentStyle={{ gap: 10, padding: 2 }}>
      <Name />
      <Address />
      <If when={addressError()}><Caption error text={addressError()!} /></If>
      <Port />
      <If when={portError()}><Caption error text={portError()!} /></If>
      <User />
      <If when={userError()}><Caption error text={userError()!} /></If>
      <If when={initial}>
        <Fingerprint />
        <Actions><TestConnection /><RemoveHost /></Actions>
        <Result />
      </If>
    </Scroll>
    <Save store={p.store} valid={valid()} save={save} cancel={p.close} />
  </DeviceDialog>;
}
