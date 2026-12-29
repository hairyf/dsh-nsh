import {
  batch,
  cleanup,
  computed,
  effect,
  List,
  type ListRef,
  Scroll,
  signal,
  Storage,
  Text,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { Dialog } from "../../../../client/components/native/dialog";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogTitle,
  Icon,
  inputLook,
  Press,
} from "../../../../client/components/gallery-ui";
import { modalEscape } from "../../../../client/components/native/modal-escape";
import { PathLabel } from "../../../../client/components/native/path-label";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";
import { HostEditor, sshAddress } from "../../../../client/app/pages/devices/ssh-hosts";
import { translator } from "../../../../client/app/pages/layout";
import {
  createSshAuth,
  SshAuthFields,
} from "../../../../client/app/features/ssh-workspace/authentication";
import { FolderPicker } from "./folder-picker";
import {
  describeFailure,
  remotePythonHint,
} from "../../../../client/app/features/ssh-workspace/workbench-state";
import {
  endpointOf,
  folderError,
  type AuthMethod,
} from "../../../../client/app/features/ssh-workspace/rpc";

export const pathKey = (h: RemoteHost) => "ssh.lastRoot." + h.id;

type Alias = { alias: string; hostname: string | null; username: string | null; port: number };
type Choice = { host: RemoteHost; detail: string; config: boolean };

// The preview is best effort. Pass the original alias to OpenSSH so it can
// resolve User, Port, Match and other settings when the connection starts.
function aliasChoice(a: Alias): Choice {
  return {
    host: {
      id: "config:" + a.alias,
      kind: "ssh",
      name: a.alias,
      address: a.alias,
      username: null,
      port: 22,
      fingerprint: null,
      relayUrl: null,
      latencyMs: null,
      connected: false,
      hasDsh: false,
    },
    detail: sshAddress(a.username, a.hostname || a.alias, a.port),
    config: true,
  };
}

export function Connect(p: {
  store: DshStore;
  host?: RemoteHost;
  path?: string;
  auth?: AuthMethod;
  reconnecting: boolean;
  busy: boolean;
  problem: string;
  clearError: () => void;
  onConnect: (host: RemoteHost, path: string, password?: string) => void;
  onClose: () => void;
}) {
  const t = translator(p.store);
  const saved = computed(() => p.store.remoteHosts().filter((h) => h.kind === "ssh"));
  const aliases = signal<Choice[]>([]);
  const loading = signal(true);
  const configError = signal(false);
  const details = signal(false);
  const expanded = signal(false);
  const hosts = computed(() => [
    ...saved().map((host) => ({
      host,
      detail: sshAddress(host.username, host.address, host.port),
      config: false,
    })),
    ...aliases(),
  ]);
  const empty = () => !loading() && !hosts().length;
  const query = signal("");
  const shown = computed(() => {
    const needle = query().trim().toLowerCase();
    return needle
      ? hosts().filter((item) =>
          (item.host.name + " " + item.detail).toLowerCase().includes(needle),
        )
      : hosts();
  });
  const editing = signal<{ host?: RemoteHost } | null>(null);
  const browsing = signal<RemoteHost | undefined>(undefined);
  const active = () => !editing() && !browsing();
  const selectedId = signal("");
  const choice = computed(() => shown().find((item) => item.host.id === selectedId()));
  const selected = () => choice()?.host;
  const auth = createSshAuth();
  const { password, secret } = auth;
  const selectedEndpoint = signal("");
  const sameHost = (host: RemoteHost) =>
    selectedId() === host.id && selectedEndpoint() === endpointOf(host);
  const authReady = () => {
    const host = selected();
    return !!host && sameHost(host) && auth.ready();
  };
  const quick = () =>
    p.reconnecting &&
    p.auth === "password" &&
    !expanded() &&
    auth.method() === "password" &&
    !!p.host &&
    sameHost(p.host) &&
    !!selected() &&
    sameHost(selected()!);
  const title = () => (quick() ? t("重新连接", "Reconnect") : t("SSH 远程工作区", "SSH workspace"));
  const path = signal("~");
  const recent = signal("");
  const pathError = computed(() => folderError(path(), t));
  const valid = () => !!selected() && !pathError();
  let revision = 0,
    disposed = false;
  cleanup(() => {
    disposed = true;
  });
  function select(host: RemoteHost, initial?: string, known?: AuthMethod) {
    if (sameHost(host)) {
      if (known && !p.busy) {
        auth.change(known);
        p.clearError();
      }
      return;
    }
    if (!initial) p.clearError();
    batch(() => {
      selectedId.set(host.id);
      selectedEndpoint.set(endpointOf(host));
      auth.restore(host, known);
      path.set(initial || "~");
      recent.set("");
    });
    const mark = ++revision;
    void Storage.getItem(pathKey(host))
      .then((raw) => {
        if (disposed || !raw || revision !== mark || p.busy) return;
        const last = JSON.parse(raw);
        if (last.endpoint === endpointOf(host) && typeof last.root === "string") {
          recent.set(last.root);
          if (!initial) path.set(last.root);
        }
      })
      .catch(() => {});
  }
  function initialSelection() {
    if (revision || disposed) return;
    const host = p.host;
    if (host) {
      const match = hosts().find(
        (item) => item.host.id === host.id && endpointOf(item.host) === endpointOf(host),
      );
      if (match) select(match.host, p.path, p.auth);
    } else if (!p.path && hosts().length) select(hosts()[0].host);
  }
  initialSelection();
  void p.store
    .requestAsync<Alias[]>("sshWorkspace/aliases", {})
    .then((rows) => {
      if (disposed) return;
      aliases.set(rows.map(aliasChoice));
      initialSelection();
    })
    .catch(() => {
      if (!disposed) configError.set(true);
    })
    .finally(() => {
      if (!disposed) loading.set(false);
    });
  function edit(host?: RemoteHost) {
    password.set("");
    editing.set({ host });
  }
  function finishEdit(
    host?: RemoteHost,
    known?: AuthMethod,
    open?: { path: string; password?: string },
  ) {
    const removed =
      editing()?.host?.id === selectedId() &&
      !hosts().some((item) => item.host.id === selectedId());
    editing.set(null);
    if (host || removed) {
      query.set("");
      const current = host ?? hosts()[0]?.host;
      if (current) select(current, open?.path ?? (!revision ? p.path : undefined), known);
      else {
        selectedId.set("");
        p.clearError();
      }
    }
    if (host && open) {
      details.set(false);
      p.onConnect(host, open.path, open.password);
    }
  }
  function choose(host: RemoteHost) {
    if (p.busy) return;
    batch(() => {
      query.set("");
      select(host, !revision ? p.path : undefined);
    });
  }
  const connect = () => {
    const host = selected();
    if (p.busy || !host || !valid() || !authReady()) return;
    const value = secret();
    password.set("");
    details.set(false);
    p.onConnect(host, path(), value);
  };
  const close = () => {
    if (active()) {
      password.set("");
      p.onClose();
    }
  };
  function browse() {
    if (p.busy || !authReady()) return;
    revision++;
    p.clearError();
    browsing.set(selected());
  }
  function pick(folder?: string) {
    const host = selected(),
      target = browsing();
    if (
      folder &&
      host &&
      target &&
      host.id === target.id &&
      endpointOf(host) === endpointOf(target)
    )
      path.set(folder);
    else password.set("");
    browsing.set(undefined);
  }
  const hint = () => {
    const error = p.problem;
    if (/^ssh\/host-key-(changed|unavailable)/.test(error)) return describeFailure(error, t);
    if (/host key|known_hosts|identification has changed/i.test(error))
      return t(
        "请在终端核对主机指纹后再连接。",
        "Verify the host fingerprint in a terminal before connecting.",
      );
    if (/could not resolve hostname|name or service not known/i.test(error))
      return t(
        "找不到这台主机，请检查主机名或 IP 地址。",
        "Host not found. Check the host name or IP address.",
      );
    if (/connection refused/i.test(error))
      return t(
        "主机拒绝了连接，请检查 SSH 端口和服务器上的 SSH 服务。",
        "Connection refused. Check the SSH port and the server’s SSH service.",
      );
    if (/timed out|^ssh\/timeout|no route to host|network is unreachable/i.test(error))
      return t(
        "无法连接到主机，请检查网络和主机地址后重试。",
        "Cannot reach the host. Check your network and the host address, then retry.",
      );
    if (/^ssh\/unavailable/i.test(error))
      return t(
        "无法启动 SSH，请检查本机是否安装了 OpenSSH 客户端。",
        "Check that the OpenSSH client is installed on this computer.",
      );
    if (/^ssh\/invalid-host/i.test(error))
      return t("请检查主机名、用户名和 SSH 端口。", "Check the host name, username and SSH port.");
    if (/^ssh\/host-changed|^ssh\/host-not-found/i.test(error))
      return t(
        "主机配置已更改，请重新打开此窗口并选择主机。",
        "The host settings changed. Reopen this dialog and select the host again.",
      );
    if (/permission denied|publickey|authentication.failed/i.test(error))
      return auth.method() === "password"
        ? t("登录失败，请检查用户名和密码。", "Sign-in failed. Check your username and password.")
        : t(
            "登录失败，请检查用户名和 SSH 密钥。",
            "Sign-in failed. Check your username and SSH key.",
          );
    const python = remotePythonHint(error, t);
    if (python) return python;
    if (/deserialize cloned data/i.test(error))
      return t(
        "本机和远程执行组件的运行时不兼容。请使用标准 Node 版 DSH，重启引擎后重试。",
        "Use the Node build of DSH and restart the engine. The local and remote runtimes are incompatible.",
      );
    if (/^ssh\/agent-unavailable|^ssh\/agent-timeout/i.test(error))
      return t(
        "请检查远程运行组件，以及本机 DSH 是否已在正常模式加载执行主机插件。",
        "Check the remote runtime and ensure the DSH execution host bundle is enabled outside safe mode.",
      );
    if (/^(?:ssh\/invalid-path|not-found:|invalid-path:|not-directory:)/.test(error))
      return t(
        "无法打开这个目录，请点“浏览”选择现有目录，避开符号链接。",
        "Cannot open this folder. Browse to an existing folder without symlinks.",
      );
    return t("连接失败，请查看详情后重试。", "Connection failed. Check the details and try again.");
  };
  const note = { fontSize: 12, lineHeight: 18 };
  const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 };
  const label = () => ({ fontSize: 13, fontWeight: "500" as const, color: colors.text });
  const rowHeight = 45;
  const visibleRows = () => (windowSize().height < 650 ? 2 : windowSize().height < 800 ? 3 : 4);
  const listHeight = () => rowHeight * Math.min(shown().length, visibleRows());
  let list: ListRef | undefined;
  // Reveal a restored or newly saved host without moving rows under the
  // pointer when the user clicks a host that's already in view.
  effect(() => {
    if (!active() || quick() || query()) return;
    const rows = shown();
    const timer = setTimeout(() => {
      if (rows.length <= visibleRows()) return;
      const index = rows.findIndex((item) => item.host.id === selectedId());
      if (index >= 0) list?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    }, 0);
    return () => clearTimeout(timer);
  });
  modalEscape(active, close);
  return (
    <>
      <Dialog
        open={active()}
        animation="fade"
        closeOnSwipe={false}
        closeOnBackdropPress={!p.busy}
        closeOnEscape
        accessibilityLabel={title()}
        onOpenChange={({ open }) => {
          if (!open) close();
        }}
        backdropStyle={backdrop()}
        style={{ width: quick() ? 420 : 560, maxWidth: "94%", maxHeight: "92%", margin: "auto" }}
      >
        <View testID="ssh-connect-dialog" style={{ ...dialogCard(), maxHeight: "100%", gap: 12 }}>
          <View style={row}>
            <Icon name="terminal" size={20} tint={colors.text} />
            <Text style={{ ...dialogTitle(), flex: 1 }}>{title()}</Text>
            <If when={quick()}>
              <Button
                testID="ssh-reconnect-settings"
                label={t("连接设置", "Connection settings")}
                size="small"
                variant="ghost"
                disabled={p.busy}
                onPress={() => {
                  password.set("");
                  expanded.set(true);
                  p.clearError();
                }}
              />
            </If>
            <If when={!quick() && !empty()}>
              <Button
                testID="ssh-add"
                label={t("添加主机", "Add host")}
                icon="plus"
                variant="ghost"
                size="small"
                disabled={p.busy}
                onPress={() => edit()}
              />
            </If>
          </View>
          <If when={!quick() && (hosts().length > 4 || !!query())}>
            <Input
              {...inputLook()}
              testID="ssh-host-search"
              value={query()}
              readonly={p.busy}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel={t("查找 SSH 主机", "Find an SSH host")}
              placeholder={t("搜索主机、别名或地址", "Search hosts, aliases or addresses")}
              onChange={(e) => {
                query.set(e.value);
                password.set("");
                p.clearError();
              }}
              onSubmit={() => {
                if (shown().length === 1) choose(shown()[0].host);
              }}
            />
          </If>
          <If
            when={!quick() && shown().length > 0}
            else={
              <If
                when={quick()}
                else={
                  <Text style={{ ...note, color: colors.muted }}>
                    {loading()
                      ? t("正在读取 SSH 配置…", "Reading SSH config…")
                      : hosts().length
                        ? t("未找到匹配的主机。", "No matching hosts.")
                        : configError()
                          ? t(
                              "无法读取本机 SSH 配置，请手动添加主机。",
                              "Cannot read the SSH configuration. Add a host manually.",
                            )
                          : t("尚未添加 SSH 主机。", "No SSH hosts yet.")}
                  </Text>
                }
              >
                <View testID="ssh-reconnect-target" style={{ gap: 4 }}>
                  <Text style={{ ...label(), userSelect: "text" }}>{choice()?.detail}</Text>
                  <PathLabel path={path()} passive />
                </View>
              </If>
            }
          >
            <List
              ref={(r) => {
                list = r;
              }}
              testID="ssh-hosts"
              each={shown()}
              keyExtractor={(item) => item.host.id}
              estimatedItemSize={rowHeight}
              style={{ height: listHeight() }}
            >
              {(item) => {
                const host = () => item().host;
                const chosen = () => host().id === selectedId();
                return (
                  <View
                    style={{
                      ...row,
                      height: rowHeight,
                      borderRadius: 7,
                      paddingRight: 8,
                      backgroundColor: chosen() ? colors.sidebarSelected : "transparent",
                    }}
                  >
                    <Press
                      testID={"ssh-host-" + host().id}
                      disabled={p.busy}
                      accessibilityLabel={host().name}
                      accessibilityState={{ selected: chosen() }}
                      onPress={() => choose(host())}
                      style={{
                        ...row,
                        height: rowHeight,
                        flex: 1,
                        paddingHorizontal: 9,
                        borderRadius: 7,
                      }}
                      hoverStyle={{ backgroundColor: colors.raised }}
                    >
                      <Icon
                        name={chosen() ? "check" : "terminal"}
                        size={15}
                        tint={chosen() ? colors.text : colors.faint}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ ...label(), numberOfLines: 1 }}>{host().name}</Text>
                        <Text
                          style={{
                            ...note,
                            color: colors.muted,
                            fontFamily: "monospace",
                            numberOfLines: 1,
                          }}
                        >
                          {item().detail}
                        </Text>
                      </View>
                    </Press>
                    <If when={!item().config}>
                      <Button
                        variant="ghost"
                        size="small"
                        disabled={p.busy}
                        label={t("编辑", "Edit")}
                        onPress={() => edit(host())}
                      />
                    </If>
                  </View>
                );
              }}
            </List>
          </If>
          <Scroll
            keyboardShouldPersistTaps="handled"
            style={{ flexShrink: 1 }}
            contentStyle={{ gap: 9, padding: 2 }}
          >
            <If when={!quick() && configError() && !empty()}>
              <Text style={{ ...note, color: colors.muted }}>
                {t(
                  "无法读取本机 SSH 配置，仍可手动添加主机。",
                  "SSH config unavailable. You can still add a host manually.",
                )}
              </Text>
            </If>
            <If when={selected()}>
              <SshAuthFields
                t={t}
                auth={auth}
                passwordOnly={quick()}
                busy={p.busy}
                autoFocus={!password() && !query()}
                clearError={p.clearError}
                submit={connect}
              />
            </If>
            <If when={!!selected() && !quick()}>
              <View style={row}>
                <Text style={label()}>{t("远程目录", "Remote folder")}</Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <If when={shown().length > visibleRows()}>
                    <Text style={{ ...note, color: colors.muted, numberOfLines: 1 }}>
                      {selected()?.name}
                    </Text>
                  </If>
                </View>
                <Button
                  size="small"
                  variant="ghost"
                  testID="ssh-browse"
                  icon="folder-open"
                  label={t("浏览", "Browse")}
                  disabled={p.busy || !authReady()}
                  onPress={browse}
                />
              </View>
              <Input
                {...inputLook()}
                testID="ssh-path"
                value={path()}
                placeholder="~/projects/app"
                readonly={p.busy}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel={t("远程目录", "Remote folder")}
                onSubmit={connect}
                onChange={({ value }) => {
                  revision++;
                  path.set(value);
                  p.clearError();
                }}
              />
              <If when={recent() && recent() !== path()}>
                <Press
                  testID="ssh-last-folder"
                  disabled={p.busy}
                  onPress={() => {
                    path.set(recent());
                    p.clearError();
                  }}
                  style={{ ...row, paddingVertical: 3 }}
                >
                  <Icon name="clock" size={13} tint={colors.muted} />
                  <Text style={{ ...note, color: colors.muted }}>
                    {t("上次打开", "Last opened")}
                  </Text>
                  <PathLabel path={recent()} passive />
                </Press>
              </If>
              <If when={pathError()}>
                <Text style={{ ...note, color: colors.warn }}>{pathError()}</Text>
              </If>
            </If>
            <If when={!!p.problem}>
              <View style={row}>
                <Text style={{ ...note, flex: 1, color: colors.danger, userSelect: "text" }}>
                  {hint()}
                </Text>
                <Button
                  variant="ghost"
                  size="small"
                  testID="ssh-error-details"
                  label={details() ? t("收起详情", "Hide details") : t("查看详情", "Show details")}
                  onPress={() => details.set(!details())}
                />
              </View>
              <If when={details()}>
                <Text style={{ ...note, color: colors.muted, userSelect: "text" }}>
                  {p.problem}
                </Text>
              </If>
            </If>
          </Scroll>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 8,
            }}
          >
            <Button
              label={t("取消", "Cancel")}
              variant="secondary"
              testID="ssh-cancel"
              onPress={close}
            />
            <If
              when={empty()}
              else={
                <Button
                  label={
                    p.busy
                      ? t("正在连接", "Connecting")
                      : quick()
                        ? t("连接", "Connect")
                        : t("打开工作区", "Open workspace")
                  }
                  testID="ssh-connect"
                  busy={p.busy}
                  disabled={p.busy || !valid() || !authReady()}
                  onPress={connect}
                />
              }
            >
              <Button
                testID="ssh-add"
                label={t("添加主机", "Add host")}
                icon="plus"
                onPress={() => edit()}
              />
            </If>
          </View>
        </View>
      </Dialog>
      <If when={editing()}>
        <HostEditor
          store={p.store}
          initial={editing()?.host}
          allowConnect={!editing()?.host}
          close={finishEdit}
        />
      </If>
      <If when={browsing()}>
        <FolderPicker
          store={p.store}
          host={browsing()!}
          path={valid() ? path() : "~"}
          password={secret}
          done={pick}
        />
      </If>
    </>
  );
}
