import { batch, cleanup, computed, type InputRef, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button, colors, Icon, inputLook, Press } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { RemoteHost, RpcResult } from "../../../shared/domain-types";
import { Tool } from "../../features/sessions/controls";
import { createSshAuth, SshAuthFields } from "../../features/ssh-workspace/authentication";
import { folderError, rememberAuth, type AuthMethod } from "../../features/ssh-workspace/rpc";
import { Actions, Field, mutate, Note, Remove, Save, translator } from "../layout";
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
              {sshAddress(host().username, host().address, host().port)}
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
  if (!p.inline)
    return (
      <Field testID={p.testID} hint={p.hint} label={p.label} value={p.value} change={p.change} />
    );
  return (
    <ConnectionField label={p.label} error={p.error}>
      <Input
        testID={p.testID}
        accessibilityLabel={p.label}
        value={p.value}
        placeholder={p.hint}
        autoCorrect={false}
        autoCapitalize="none"
        keyboardType={p.numeric ? "number-pad" : "default"}
        ref={p.inputRef}
        returnKeyType={p.last ? "done" : "next"}
        onSubmit={p.submit}
        onChange={({ value }) => p.change(value)}
        {...inputLook({ style: { height: 44 } })}
      />
    </ConnectionField>
  );
}

export function sshAddress(user: string | null, host: string, port: number) {
  return (user ? user + "@" : "") + (host.includes(":") ? "[" + host + "]" : host) + ":" + port;
}

// Extract only the destination and optional SSH port. Never execute the pasted
// string or interpret commands, quoting, forwarding or other SSH options.
function destination(text: string): { host: string; user?: string; port?: string } {
  const input = text.trim();
  const ssh = /^ssh[ \t]+(?:-p[ \t]*(\d+)[ \t]+)?([^\s]+)(?:[ \t]+-p[ \t]*(\d+))?$/.exec(input);
  const match = /^(?:([\w.-]+)@)?(?:\[([\da-f:]*:[\da-f:.]+)\]|([\w.-]+))(?::(\d+))?$/i.exec(
    ssh?.[2] ?? input,
  );
  if (!match || (ssh && (match[4] || (ssh[1] && ssh[3])))) return { host: input };
  return { host: match[2] || match[3], user: match[1], port: ssh?.[1] ?? ssh?.[3] ?? match[4] };
}

function validHost(host: string) {
  if (!host.includes(":")) return /^(?!-)[\w.-]{1,255}$/.test(host);
  if (!/^[\da-f:.]{2,45}$/i.test(host)) return false;
  try {
    return !!new URL("http://[" + host + "]/").hostname;
  } catch {
    return false;
  }
}

export function HostEditor(p: {
  store: DshStore;
  initial?: RemoteHost;
  inline?: boolean;
  canCancel?: boolean;
  allowConnect?: boolean;
  close: (
    saved?: RemoteHost,
    method?: AuthMethod,
    open?: { path: string; password?: string },
  ) => void;
}) {
  const t = translator(p.store);
  const { initial, inline } = p;
  const name = signal(!inline && initial?.name === initial?.address ? "" : (initial?.name ?? ""));
  const address = signal(initial?.address ?? "");
  const port = signal(String(initial?.port ?? 22));
  const username = signal(initial?.username ?? "");
  const auth = createSshAuth(inline ? undefined : initial);
  const { method, password } = auth;
  const path = signal("~");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const probe = signal<RpcResult<"remote/probe"> | null>(null);
  // The onboarding form accepts the address and username in separate fields.
  const target = computed<ReturnType<typeof destination>>(() =>
    inline ? { host: address().trim() } : destination(address()),
  );
  const hostPort = () => target().port ?? port().trim();
  const user = () => target().user ?? username().trim();
  const splitAddress = () => {
    const value = target();
    if (!validHost(value.host)) return;
    batch(() => {
      address.set(value.host);
      if (value.user) username.set(value.user);
      if (value.port) port.set(value.port);
    });
  };
  const validPort = () =>
    /^\d+$/.test(hostPort()) && Number(hostPort()) > 0 && Number(hostPort()) <= 65535;
  const validAddress = () => validHost(target().host);
  const validUser = () => /^(?!-)[\w.-]{0,255}$/.test(user());
  const sameEndpoint = () =>
    target().host === initial?.address && Number(hostPort()) === initial?.port;
  const unchanged = () => sameEndpoint() && user() === (initial?.username ?? "");
  const valid = () =>
    (!inline || !!name().trim()) && !!method() && validAddress() && validUser() && validPort();
  const pathError = computed(() => folderError(path(), t));
  const canConnect = () => valid() && !pathError() && auth.ready();
  const save = (open = false) => {
    const selected = method();
    if (!valid() || !selected || (open && !canConnect())) return;
    const host = p.store.call<RpcResult<"remote/save">>("remote/save", {
      id: initial?.id,
      name: name().trim() || target().host,
      kind: "ssh",
      address: target().host,
      port: Number(hostPort()),
      username: user() || null,
      fingerprint: sameEndpoint() ? initial?.fingerprint : null,
      hasDsh: unchanged() && (probe()?.hasDsh ?? initial?.hasDsh ?? false),
    });
    if (!host) return;
    if (!inline) rememberAuth(host, selected);
    p.store.refreshBootstrap();
    const secret = open ? auth.secret() : undefined;
    password.set("");
    p.close(host, selected, open ? { path: path(), password: secret } : undefined);
  };
  const probing = signal(false);
  const test = async () => {
    if (!initial || method() !== "key" || !unchanged() || !valid() || probing()) return;
    probing.set(true);
    probe.set(null);
    const result = await p.store.callAsync<RpcResult<"remote/probe">>("remote/probe", { id: initial.id });
    if (disposed) return;
    probing.set(false);
    if (!unchanged() || method() !== "key") return;
    probe.set(result);
  };

  let portRef: InputRef | undefined, userRef: InputRef | undefined, nameRef: InputRef | undefined;
  const addressError = () =>
    address() && !validAddress()
      ? inline
        ? t("请输入主机名或 IP 地址", "Enter a host name or IP address")
        : t(
            "请输入主机名、IP 地址或“用户名@主机名”。",
            "Enter a host name, IP address or user@host.",
          )
      : undefined;
  const portError = () =>
    !validPort()
      ? t("请输入 1 至 65535 之间的端口号。", "Enter a port from 1 to 65535.")
      : undefined;
  const userError = () =>
    !validUser()
      ? inline
        ? t("请输入有效的用户名", "Enter a valid username")
        : t(
            "用户名只能包含英文字母、数字、下划线、点和连字符，不能以连字符开头。",
            "Use letters, numbers, underscores, dots or hyphens. Avoid a leading hyphen.",
          )
      : undefined;
  const changeTarget = (field: typeof address, value: string) => {
    field.set(value);
    password.set("");
  };
  const Endpoint = () => (
    <>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: inline ? 12 : 10 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          {inline ? (
            <HostField
              inline
              testID="devices-ssh-address"
              label={t("主机名或 IP", "Host or IP")}
              hint="192.168.1.10"
              value={address()}
              change={(v) => changeTarget(address, v)}
              submit={() => portRef?.focus()}
            />
          ) : (
            <>
              <Note text={t("主机名或 IP 地址", "Host name or IP address")} />
              <Input
                {...inputLook()}
                autoFocus={!initial}
                autoCapitalize="none"
                autoCorrect={false}
                testID="devices-ssh-address"
                accessibilityLabel={t("主机名或 IP 地址", "Host name or IP address")}
                value={address()}
                placeholder="example.com"
                onBlur={splitAddress}
                onSubmit={splitAddress}
                onChange={({ value }) => changeTarget(address, value)}
              />
            </>
          )}
        </View>
        <View style={{ width: inline ? 84 : 86 }}>
          <Port />
        </View>
      </View>
      <If when={addressError()}>
        <Caption error text={addressError()!} />
      </If>
      <If when={portError()}>
        <Caption error text={portError()!} />
      </If>
    </>
  );
  const Port = () => (
    <HostField
      inline={inline}
      testID="devices-ssh-port"
      label={inline ? t("端口", "Port") : t("SSH 端口", "SSH port")}
      numeric
      value={port()}
      change={(v) => changeTarget(port, v)}
      inputRef={(ref) => {
        portRef = ref;
      }}
      submit={() => userRef?.focus()}
    />
  );
  const User = () => (
    <HostField
      inline={inline}
      testID="devices-ssh-user"
      label={inline ? t("用户名（可选）", "Username (optional)") : t("用户名", "Username")}
      hint={inline ? "alex" : undefined}
      value={username()}
      change={(v) => changeTarget(username, v)}
      inputRef={(ref) => {
        userRef = ref;
      }}
      submit={() => nameRef?.focus()}
      error={userError()}
    />
  );
  const Name = () => (
    <HostField
      inline={inline}
      testID="devices-ssh-name"
      label={inline ? t("名称", "Name") : t("显示名称（可选）", "Display name (optional)")}
      hint={inline ? t("工作电脑", "Work computer") : validAddress() ? target().host : ""}
      value={name()}
      change={(v) => name.set(v)}
      inputRef={(ref) => {
        nameRef = ref;
      }}
      submit={() => save()}
      last
    />
  );
  const Fingerprint = () => <If when={sameEndpoint() && initial?.fingerprint}>
    <Caption text={`${t("指纹", "Fingerprint")} · ${initial?.fingerprint}`} />
  </If>;
  const TestConnection = () => <Button testID="devices-ssh-probe" variant="secondary" size={inline ? "large" : undefined}
    busy={probing()} disabled={!unchanged() || !valid()} label={t("检测连接", "Test connection")} onPress={test} />;
  const Result = () => (
    <If when={method() === "key" && unchanged() && probe()}>
      <Caption text={probe()?.detail ?? ""} />
    </If>
  );
  const RemoveHost = () => <Remove store={p.store} remove={() => {
    if (initial && mutate(p.store, "remote/delete", { id: initial.id })) p.close();
  }} />;

  if (inline)
    return (
      <View testID="mobile-ssh-form" style={{ gap: 12 }}>
        <Endpoint />
        <User />
        <Name />
        <Fingerprint />
        <Button
          testID="mobile-ssh-save"
          size="large"
          label={t("保存主机", "Save host")}
          disabled={!valid()}
          onPress={() => save()}
        />
        <If when={initial}>
          <TestConnection />
          <Result />
        </If>
        <If when={p.canCancel}>
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}
          >
            <Button
              testID="mobile-ssh-cancel"
              variant="ghost"
              label={t("取消", "Cancel")}
              onPress={() => p.close()}
            />
            <If when={initial}>
              <RemoveHost />
            </If>
          </View>
        </If>
      </View>
    );
  return (
    <DeviceDialog
      title={initial ? t("编辑 SSH 主机", "Edit SSH host") : t("添加 SSH 主机", "Add SSH host")}
      close={() => p.close()}
    >
      <Scroll
        keyboardShouldPersistTaps="handled"
        style={{ flexShrink: 1 }}
        contentStyle={{ gap: 10, padding: 2 }}
      >
        <Endpoint />
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <User />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Name />
          </View>
        </View>
        <If when={userError()}>
          <Caption error text={userError()!} />
        </If>
        <SshAuthFields
          t={t}
          auth={auth}
          autoFocus
          submit={p.allowConnect ? () => save(true) : undefined}
        />
        <If when={p.allowConnect}>
          <Field
            label={t("远程目录", "Remote folder")}
            testID="ssh-new-host-path"
            value={path()}
            change={(v) => path.set(v)}
          />
          <If when={pathError()}>
            <Caption error text={pathError()} />
          </If>
        </If>
        <If when={initial}>
          <Fingerprint />
          <Actions>
            <If when={method() === "key"}>
              <TestConnection />
            </If>
            <RemoveHost />
          </Actions>
          <Result />
        </If>
      </Scroll>
      <If
        when={p.allowConnect}
        else={<Save store={p.store} valid={valid()} save={() => save()} cancel={() => p.close()} />}
      >
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Button
            testID="ssh-save-host"
            variant="ghost"
            label={t("仅保存", "Save only")}
            disabled={!valid()}
            onPress={() => save()}
          />
          <View style={{ flex: 1 }} />
          <Button variant="secondary" label={t("取消", "Cancel")} onPress={() => p.close()} />
          <Button
            testID="ssh-save-connect"
            label={t("保存并连接", "Save and connect")}
            disabled={!canConnect()}
            onPress={() => save(true)}
          />
        </View>
      </If>
    </DeviceDialog>
  );
}
