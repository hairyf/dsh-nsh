import { batch, cleanup, computed, type InputRef, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, Input, Select } from "nsh/base";
import {
  backdrop,
  Button,
  buttonLook,
  buttonLabel,
  colors,
  dialogCard,
  dialogTitle,
  fieldLook,
  Icon,
  inputLook,
  listboxPopup,
  listboxPopupStarting,
  optionClass,
  OptionRow,
} from "../../../../client/components/gallery-ui";
import { Dialog } from "../../../../client/components/native/dialog";
import { modalEscape } from "../../../../client/components/native/modal-escape";
import { Glyph, Tool } from "../../../../client/app/features/sessions/controls";
import { destination, validHost } from "../../../../client/app/pages/devices/ssh-hosts";
import { mutate, Remove, translator } from "../../../../client/app/pages/layout";
import { createSshAuth } from "../../../../client/app/features/ssh-workspace/authentication";
import {
  connectRemote,
  folderError,
  invalidPassword,
  openingRequest,
  rememberAuth,
  type AuthMethod,
} from "../../../../client/app/features/ssh-workspace/rpc";
import { describeFailure } from "../../../../client/app/features/ssh-workspace/workbench-state";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";

export function ConnectionForm(p: {
  store: DshStore;
  initial?: RemoteHost;
  close: (
    host?: RemoteHost,
    known?: AuthMethod,
    open?: { path: string; password?: string },
  ) => void;
}) {
  const t = translator(p.store);
  const { initial } = p;
  const title = initial ? t("编辑连接", "Edit connection") : t("新建连接", "New Connection");
  const address = signal(initial?.address ?? "");
  const port = signal(String(initial?.port ?? 22));
  const username = signal(initial?.username ?? "");
  const name = signal(initial?.name === initial?.address ? "" : (initial?.name ?? ""));
  const path = signal("");
  const auth = createSshAuth(initial);
  if (!initial) auth.change("password");
  const visible = signal(false);
  const advanced = signal(false);
  const busy = signal(false);
  const success = signal(false);
  const error = signal("");
  const target = computed(() => destination(address()));
  const hostPort = () => target().port ?? port().trim();
  const user = () => target().user ?? username().trim();
  const addressValid = () => validHost(target().host);
  const portValid = () =>
    /^\d+$/.test(hostPort()) && Number(hostPort()) > 0 && Number(hostPort()) <= 65535;
  const userValid = () => /^(?!-)[\w.-]{0,255}$/.test(user());
  const valid = () => !!auth.method() && addressValid() && portValid() && userValid() && !busy();
  const validConnection = () => valid() && auth.ready();
  const canConnect = () => validConnection() && (!path() || !folderError(path(), t));
  const validation = () => {
    if (address() && !addressValid())
      return t("请输入主机名或 IP 地址。", "Enter a host name or IP address.");
    if (!portValid()) return t("端口范围为 1 至 65535。", "Enter a port from 1 to 65535.");
    if (!userValid()) return t("请输入有效的用户名。", "Enter a valid username.");
    if (invalidPassword(auth.password()))
      return t(
        "密码不能含换行符或空字符，最多 1023 字节。",
        "Use up to 1023 bytes without line breaks or null characters.",
      );
    if (path()) return folderError(path(), t);
    return "";
  };
  const split = () => {
    const parsed = target();
    if (!addressValid()) return;
    batch(() => {
      address.set(parsed.host);
      if (parsed.user) username.set(parsed.user);
      if (parsed.port) port.set(parsed.port);
    });
  };
  let portRef: InputRef | undefined,
    userRef: InputRef | undefined,
    passwordRef: InputRef | undefined,
    nameRef: InputRef | undefined;
  let disposed = false;
  let pending: ReturnType<typeof openingRequest> | undefined;
  let revision = 0;
  const close = () => p.close();
  modalEscape(() => true, close);
  cleanup(() => {
    disposed = true;
    void pending?.cancel();
  });
  function clear() {
    revision++;
    error.set("");
    success.set(false);
  }
  const changeTarget = (field: typeof address, value: string) => {
    clear();
    field.set(value);
    auth.password.set("");
    visible.set(false);
  };
  const draft = (): RemoteHost => ({
    id: "draft",
    kind: "ssh",
    name: target().host,
    address: target().host,
    port: Number(hostPort()),
    username: user() || null,
    hasDsh: false,
    connected: false,
    latencyMs: null,
    fingerprint: null,
    relayUrl: null,
  });
  async function testConnection() {
    if (!validConnection()) return;
    clear();
    const mark = revision;
    busy.set(true);
    pending = openingRequest(p.store);
    try {
      const remote = await connectRemote(
        p.store,
        draft(),
        "~",
        true,
        auth.secret(),
        pending.requestId,
      );
      pending = undefined;
      await remote.close();
      if (!disposed && mark === revision) success.set(true);
    } catch (e) {
      if (!disposed && mark === revision) error.set(describeFailure(e, t));
    } finally {
      pending = undefined;
      if (!disposed) busy.set(false);
    }
  }
  function save(open: boolean) {
    const method = auth.method();
    if (!method || !valid() || (open && !canConnect())) return;
    const next = draft();
    const same = next.address === initial?.address && next.port === initial.port;
    const saved = p.store.call<RemoteHost>("remote/save", {
      id: initial?.id,
      kind: "ssh",
      name: name().trim() || next.address,
      address: next.address,
      port: next.port,
      username: next.username,
      fingerprint: same ? initial?.fingerprint : null,
      hasDsh: same && initial?.username === next.username && initial.hasDsh,
    });
    if (!saved) return;
    rememberAuth(saved, method);
    p.store.refreshBootstrap();
    p.close(saved, method, open ? { path: path(), password: auth.secret() } : undefined);
  }
  const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 };
  const caption = () => ({ fontSize: 13, lineHeight: 18, color: colors.text });
  const field = () => inputLook({ style: { height: 40 } });
  const options = [
    { value: "password", title: t("密码", "Password") },
    { value: "key", title: t("SSH 密钥", "SSH key") },
  ];
  const connect = () => save(true);
  return (
    <Dialog
      open
      animation="fade"
      role="dialog"
      accessibilityLabel={title}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      backdropStyle={backdrop()}
      style={{ margin: "auto", width: 600, maxWidth: "96%", maxHeight: "94%" }}
    >
      <View
        testID="ssh-new-connection"
        style={{ ...dialogCard(), borderRadius: 28, padding: 24, gap: 18, maxHeight: "100%" }}
      >
        <View style={row}>
          <Text style={{ ...dialogTitle(), fontSize: 25, flex: 1 }}>{title}</Text>
          <Tool name="close" label={t("关闭", "Close")} onPress={close} />
        </View>
        <Scroll
          style={{ flexShrink: 1 }}
          contentStyle={{ gap: 12, padding: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={row}>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={caption()}>{t("主机", "Host")}</Text>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Input
                  {...inputLook({ style: { height: 40, flex: 1, minWidth: 0, paddingLeft: 32 } })}
                  autoFocus={!initial}
                  readonly={busy()}
                  autoCapitalize="none"
                  autoCorrect={false}
                  testID="devices-ssh-address"
                  accessibilityLabel={t("主机", "Host")}
                  value={address()}
                  placeholder={t(
                    "服务器地址或 SSH 配置别名",
                    "server.example.com or SSH config alias",
                  )}
                  onBlur={split}
                  onSubmit={() => {
                    split();
                    portRef?.focus();
                  }}
                  onChange={({ value }) => changeTarget(address, value)}
                />
                <View style={{ position: "absolute", left: 9, pointerEvents: "none" }}>
                  <Glyph name="server" size={16} tint={colors.muted} />
                </View>
              </View>
            </View>
            <View style={{ width: 96, gap: 6 }}>
              <Text style={caption()}>{t("端口", "Port")}</Text>
              <Input
                {...field()}
                ref={(ref) => {
                  portRef = ref;
                }}
                readonly={busy()}
                testID="devices-ssh-port"
                value={port()}
                keyboardType="number-pad"
                onSubmit={() => userRef?.focus()}
                onChange={({ value }) => changeTarget(port, value)}
              />
            </View>
          </View>
          <View style={row}>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={caption()}>{t("用户名", "Username")}</Text>
              <Input
                {...field()}
                ref={(ref) => {
                  userRef = ref;
                }}
                testID="devices-ssh-user"
                value={username()}
                readonly={busy()}
                placeholder="root"
                autoCorrect={false}
                autoCapitalize="none"
                onSubmit={() => (passwordRef ?? nameRef)?.focus()}
                onChange={({ value }) => changeTarget(username, value)}
              />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={{ ...caption(), color: colors.muted }}>
                {t("认证方式", "Authentication method")}
              </Text>
              <Select
                value={auth.method() ?? null}
                disabled={busy()}
                items={options}
                accessibilityLabel={t("认证方式", "Authentication method")}
                offset={4}
                margin={8}
                popupStyle={listboxPopup({ minWidth: 160 })}
                popupStartingStyle={listboxPopupStarting()}
                backdropStyle={backdrop()}
                itemClass={optionClass}
                renderItem={(item) => <OptionRow item={item} />}
                onChange={({ value }) => {
                  clear();
                  visible.set(false);
                  auth.change(value as AuthMethod);
                }}
                trigger={
                  <BaseButton
                    {...fieldLook({ style: { height: 40, paddingHorizontal: 12 } })}
                    testID="ssh-auth-method"
                    disabled={busy()}
                  >
                    <Text style={{ ...caption(), flex: 1 }}>
                      {options.find((item) => item.value === auth.method())?.title}
                    </Text>
                    <Icon name="chevron-down" size={13} tint={colors.muted} />
                  </BaseButton>
                }
              />
            </View>
          </View>
          <If when={auth.method() === "password"}>
            <View style={{ gap: 6 }}>
              <Text style={caption()}>{t("密码", "Password")}</Text>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Input
                  {...inputLook({
                    style: { height: 40, flex: 1, minWidth: 0, paddingLeft: 32, paddingRight: 38 },
                  })}
                  ref={(ref) => {
                    passwordRef = ref;
                  }}
                  readonly={busy()}
                  testID="ssh-password"
                  masked={!visible()}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel={t("SSH 密码", "SSH password")}
                  placeholder={t("输入 SSH 密码", "Enter SSH password")}
                  value={auth.password()}
                  onChange={({ value }) => {
                    clear();
                    auth.password.set(value);
                  }}
                  onSubmit={connect}
                />
                <View style={{ position: "absolute", left: 9, pointerEvents: "none" }}>
                  <Glyph name="key" size={16} tint={colors.muted} />
                </View>
                <View style={{ position: "absolute", right: 6 }}>
                  <Tool
                    testID="ssh-toggle-password"
                    name={visible() ? "eye-off" : "eye"}
                    label={
                      visible() ? t("隐藏密码", "Hide password") : t("显示密码", "Show password")
                    }
                    onPress={() => visible.set(!visible())}
                  />
                </View>
              </View>
            </View>
          </If>
          <View style={{ gap: 6 }}>
            <Text style={caption()}>{t("名称（可选）", "Name (optional)")}</Text>
            <Input
              {...field()}
              ref={(ref) => {
                nameRef = ref;
              }}
              readonly={busy()}
              testID="devices-ssh-name"
              placeholder={t("例如 prod-gpu（默认使用主机名）", "e.g. prod-gpu (defaults to host)")}
              value={name()}
              onChange={({ value }) => name.set(value)}
              onSubmit={connect}
            />
          </View>
          <View style={{ alignItems: "flex-start" }}>
            <Button
              testID="ssh-advanced"
              size="small"
              variant="ghost"
              icon={advanced() ? "chevron-up" : "chevron-down"}
              label={t("高级设置", "Advanced settings")}
              onPress={() => advanced.set(!advanced())}
            />
          </View>
          <If when={advanced()}>
            <Text style={caption()}>{t("远程目录", "Remote folder")}</Text>
            <Input
              {...field()}
              readonly={busy()}
              testID="ssh-new-host-path"
              placeholder={t("连接后选择文件夹", "Choose a folder after connecting")}
              value={path()}
              onChange={({ value }) => path.set(value)}
              onSubmit={connect}
            />
            <If when={initial && !busy()}>
              <Remove
                store={p.store}
                remove={() => {
                  if (initial && mutate(p.store, "remote/delete", { id: initial.id })) close();
                }}
              />
            </If>
          </If>
          <If when={validation() || error()}>
            <Text style={{ ...caption(), color: colors.danger }}>{validation() || error()}</Text>
          </If>
          <If when={success()}>
            <Text style={caption()}>{t("连接成功", "Connection successful")}</Text>
          </If>
        </Scroll>
        <View
          style={{
            ...row,
            marginHorizontal: -24,
            paddingHorizontal: 24,
            paddingTop: 12,
            borderTopWidth: 1,
            borderColor: colors.border,
          }}
        >
          <BaseButton
            testID="ssh-test-connection"
            disabled={!validConnection()}
            onPress={() => void testConnection()}
            {...buttonLook("ghost", {
              style: { height: 32, gap: 5 },
              disabled: () => !validConnection(),
            })}
          >
            <Glyph name="activity" size={15} tint={colors.muted} />
            <Text style={{ ...caption(), color: colors.muted }}>
              {busy() ? t("正在测试…", "Testing…") : t("测试连接", "Test connection")}
            </Text>
          </BaseButton>
          <View style={{ flex: 1 }} />
          <Button
            testID="ssh-save-host"
            variant="ghost"
            label={t("保存", "Save")}
            disabled={!valid()}
            onPress={() => save(false)}
          />
          <BaseButton
            testID="ssh-save-connect"
            disabled={!canConnect()}
            onPress={connect}
            {...buttonLook("primary", {
              style: { width: 88, height: 32, borderRadius: 8 },
              disabled: () => !canConnect(),
            })}
          >
            <Text style={buttonLabel("primary", { disabled: () => !canConnect() })}>
              {t("连接", "Connect")}
            </Text>
          </BaseButton>
        </View>
      </View>
    </Dialog>
  );
}
