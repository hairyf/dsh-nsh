import {
  batch,
  cleanup,
  computed,
  linkedSignal,
  Scroll,
  signal,
  Storage,
  Text,
  View,
  type ViewRef,
} from "nsh";
import { Button as BaseButton, ContextMenu, Input, Menu, MenuItem } from "nsh/base";
import { Action, Glyph, Separator } from "../../../../client/app/features/sessions/controls";
import {
  Button,
  buttonLabel,
  buttonLook,
  colors,
  Icon,
  menuPopup,
  menuItemLook,
  menuItemLabel,
  menuItemNote,
  Spinner,
  fieldLook,
  inputLook,
} from "../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";
import { sshAddress } from "../../../../client/app/pages/devices/ssh-hosts";
import { ConnectionForm } from "./connection-form";
import { translator } from "../../../../client/app/pages/layout";
import {
  createSshAuth,
  SshAuthFields,
} from "../../../../client/app/features/ssh-workspace/authentication";
import { LocalTargets, type LocalKind } from "./local-targets";
import { describeFailure } from "../../../../client/app/features/ssh-workspace/workbench-state";
import { FolderPicker } from "./folder-picker";
import { InlineError } from "../../../../client/app/ui/inline-error";
import { hostError } from "./host-error";
import {
  endpointOf,
  folderError,
  type AuthMethod,
} from "../../../../client/app/features/ssh-workspace/rpc";

export const pathKey = (h: RemoteHost) => "ssh.lastRoot." + h.id;

type Alias = { alias: string; hostname: string | null; username: string | null; port: number };
type Choice = { host: RemoteHost; detail: string };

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
  };
}

export function Connect(p: {
  store: DshStore;
  host?: RemoteHost;
  path?: string;
  auth?: AuthMethod;
  busy: boolean;
  problem: string;
  clearError: () => void;
  local?: LocalKind;
  lockTarget?: (locked: boolean) => void;
  onConnect: (
    host: RemoteHost,
    path: string,
    password?: string,
    project?: { name: string; created: (path: string) => void },
  ) => void;
}) {
  const t = translator(p.store);
  const saved = computed(() => p.store.remoteHosts().filter((h) => h.kind === "ssh"));
  const aliases = signal<Choice[]>([]);
  const loading = signal(true);
  const configError = signal(false);
  const details = signal(false);
  const hosts = computed(() => [
    ...saved().map((host) => ({
      host,
      detail: sshAddress(host.username, host.address, host.port),
    })),
    ...aliases(),
  ]);
  const hostWidth = signal(300);
  const menuOpen = signal(false);
  const query = signal("");
  const choices = computed(() => {
    const needle = query().trim().toLowerCase();
    return needle
      ? hosts().filter(({ host, detail }) =>
          (host.name + " " + detail).toLowerCase().includes(needle),
        )
      : hosts();
  });
  const rows = new Map<string, ViewRef>();
  const hostPopup = () =>
    menuPopup({ minWidth: Math.min(hostWidth(), hosts().length > 6 ? 260 : 160) });
  const editing = signal<{ host?: RemoteHost } | null>(null);
  const browser = linkedSignal((): { host: RemoteHost; loading: boolean } | undefined => {
    p.store.deviceScope();
    return undefined;
  });
  const browseError = linkedSignal((): string => {
    p.store.deviceScope();
    return "";
  });
  const browsing = () => browser()?.host;
  const connecting = () => !!browser()?.loading;
  const selectedId = signal("");
  const localTarget = signal<RemoteHost | undefined>(undefined);
  const selected = () =>
    p.local ? localTarget() : hosts().find((item) => item.host.id === selectedId())?.host;
  const auth = createSshAuth();
  const { password, secret } = auth;
  const selectedEndpoint = signal("");
  const sameHost = (host: RemoteHost) =>
    selectedId() === host.id && selectedEndpoint() === endpointOf(host);
  const authReady = () => {
    const host = selected();
    return !!host && sameHost(host) && auth.ready();
  };
  const path = signal("");
  const project = signal("");
  const manual = signal(!!p.host && !!p.path);
  const projectError = () => {
    const name = project().trim();
    if (name === "." || name === ".." || /[\/\\\p{Cc}]/u.test(name))
      return t("请输入单个项目名称。", "Enter a project name without path separators.");
    return "";
  };
  const recent = signal("");
  const pathError = computed(() => folderError(path(), t));
  const valid = () => !!selected() && !pathError();
  let revision = 0,
    disposed = false;
  cleanup(() => {
    disposed = true;
    p.lockTarget?.(false);
  });
  function resetBrowser() {
    browser.set(undefined);
    browseError.set("");
  }
  function chooseLocal(host?: RemoteHost) {
    if (host && sameHost(host)) return;
    batch(() => {
      revision++;
      localTarget.set(host);
      selectedId.set(host?.id || "");
      selectedEndpoint.set(host ? endpointOf(host) : "");
      path.set("");
      project.set("");
      resetBrowser();
      p.clearError();
    });
  }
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
      resetBrowser();
      selectedId.set(host.id);
      selectedEndpoint.set(endpointOf(host));
      auth.restore(host, known);
      project.set("");
      path.set(initial || "");
      recent.set("");
    });
    const mark = ++revision;
    void Storage.getItem(pathKey(host))
      .then((raw) => {
        if (disposed || !raw || revision !== mark || p.busy) return;
        const last = JSON.parse(raw);
        if (last.endpoint === endpointOf(host) && typeof last.root === "string") {
          recent.set(last.root);
          if (!initial && manual()) path.set(last.root);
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
  if (!p.local) initialSelection();
  if (!p.local)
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
    resetBrowser();
    password.set("");
    p.lockTarget?.(true);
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
    p.lockTarget?.(false);
    if (host || removed) {
      const current = host ?? hosts()[0]?.host;
      if (current) select(current, open?.path ?? (!revision ? p.path : undefined), known);
      else {
        selectedId.set("");
        p.clearError();
      }
    }
    if (host && open) {
      details.set(false);
      if (open.path) p.onConnect(host, open.path, open.password);
      else {
        password.set(open.password ?? "");
        browse();
      }
    }
  }
  function choose(host: RemoteHost) {
    if (p.busy) return;
    select(host, !revision ? p.path : undefined);
  }
  const ready = () =>
    !p.busy && !browsing() && authReady() && (project().trim() ? !projectError() : valid());
  const picked = (folder: string) => {
    resetBrowser();
    project.set("");
    path.set(folder);
    p.clearError();
  };
  const connect = () => {
    const host = selected();
    if (!host || !ready()) return;
    const value = secret();
    password.set("");
    details.set(false);
    const name = project().trim();
    p.onConnect(host, path(), value, name ? { name, created: picked } : undefined);
  };
  function browse() {
    if (p.busy || browsing() || !authReady()) return;
    revision++;
    p.clearError();
    browseError.set("");
    browser.set({ host: selected()!, loading: true });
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
      picked(folder);
    else {
      password.set("");
      resetBrowser();
    }
  }
  const hint = () => {
    const error = p.problem;
    if (p.local && !error.startsWith("already-exists:")) return hostError(p.local, error, t);
    if (error.startsWith("already-exists:"))
      return t(
        "项目文件夹已存在，请更换名称或选择已有目录。",
        "This project already exists. Choose another name or open the existing folder.",
      );
    if (/^ssh\/(host-key-verification-failed|network-error|timeout|sftp-unavailable)/.test(error))
      return describeFailure(error, t);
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
  function Dialogs() {
    return (
      <>
        <If when={editing()}>
          <ConnectionForm store={p.store} initial={editing()?.host} close={finishEdit} />
        </If>
        <If when={browsing()}>
          <FolderPicker
            store={p.store}
            host={browsing()!}
            path={valid() ? path() : "~"}
            password={secret}
            ready={() => {
              browser.set({ host: browsing()!, loading: false });
              p.lockTarget?.(true);
            }}
            unlock={() => p.lockTarget?.(false)}
            failed={(message) => {
              resetBrowser();
              browseError.set(message);
            }}
            done={pick}
          />
        </If>
      </>
    );
  }
  function Failure() {
    return (
      <If when={!!p.problem}>
        <View style={row}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <InlineError message={hint()} detail={p.problem} />
          </View>
          <Button
            variant="ghost"
            size="small"
            testID="ssh-error-details"
            label={details() ? t("收起详情", "Hide details") : t("查看详情", "Show details")}
            onPress={() => details.set(!details())}
          />
        </View>
        <If when={details()}>
          <InlineError message={p.problem} />
        </If>
      </If>
    );
  }
  {
    const field = () => fieldLook({ style: { height: 40, gap: 8, paddingHorizontal: 12 } });
    const caption = () => ({ ...note, color: colors.muted });
    const extra = () => manual() || auth.method() === "password";
    const hostLabel = () =>
      selected()?.name ??
      (loading() ? t("正在读取主机…", "Loading hosts…") : t("选择主机", "Select host"));
    return (
      <>
        <Scroll
          testID="ssh-workspace-form"
          style={{ flexShrink: 1 }}
          contentStyle={{ gap: 16, padding: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <If when={!!p.local}>
            <LocalTargets
              store={p.store}
              kind={p.local!}
              busy={p.busy}
              value={selectedId()}
              choose={chooseLocal}
            />
          </If>
          <If when={!p.local}>
            <View style={{ gap: 6 }} onLayout={({ bounds }) => hostWidth.set(bounds.size.width)}>
              <Text style={caption()}>{t("主机", "Host")}</Text>
              <ContextMenu
                disabled={p.busy || !selected()}
                {...menuPopup()}
                trigger={
                  <View>
                    <Menu
                      align="start"
                      margin={8}
                      offset={4}
                      {...hostPopup()}
                      popupStyle={{ ...hostPopup().popupStyle, maxWidth: hostWidth() }}
                      open={menuOpen()}
                      onOpenChange={({ open }) => {
                        menuOpen.set(open);
                        if (!open) query.set("");
                      }}
                      trigger={
                        <BaseButton
                          {...field()}
                          testID="ssh-host-selector"
                          disabled={p.busy}
                          accessibilityLabel={hostLabel()}
                        >
                          <Text style={{ ...label(), flex: 1, numberOfLines: 1 }}>
                            {hostLabel()}
                          </Text>
                          <Icon
                            name={menuOpen() ? "chevron-up" : "chevron-down"}
                            size={13}
                            tint={colors.muted}
                          />
                        </BaseButton>
                      }
                    >
                      <If when={menuOpen() && hosts().length > 6}>
                        <Input
                          {...inputLook()}
                          autoFocus
                          testID="ssh-host-search"
                          value={query()}
                          placeholder={t("筛选主机", "Filter hosts")}
                          autoCorrect={false}
                          autoCapitalize="none"
                          onChange={({ value }) => query.set(value)}
                          onKeyDown={({ key }) => {
                            if (key === "ArrowDown")
                              rows.get(choices()[0]?.host.id ?? "@add")?.focus();
                            if (key === "ArrowUp") rows.get("@add")?.focus();
                          }}
                          onSubmit={() => {
                            const first = choices()[0];
                            if (!first) return;
                            choose(first.host);
                            menuOpen.set(false);
                            query.set("");
                          }}
                        />
                        <If when={!choices().length}>
                          <Text style={{ ...menuItemNote(), padding: 8 }}>
                            {t("没有匹配的主机", "No matching hosts")}
                          </Text>
                        </If>
                      </If>
                      <Each of={choices()} key={(choice) => choice.host.id}>
                        {(choice) => {
                          const id = choice().host.id;
                          cleanup(() => {
                            rows.delete(id);
                          });
                          return (
                            <MenuItem
                              testID={"ssh-host-" + id}
                              role="menuitemradio"
                              ref={(ref) => {
                                if (ref) rows.set(id, ref);
                              }}
                              accessibilityLabel={choice().host.name}
                              accessibilityDescription={choice().detail}
                              checked={selectedId() === id}
                              onSelect={() => choose(choice().host)}
                              {...menuItemLook({
                                tall: true,
                                style: { alignItems: "center", paddingVertical: 4 },
                              })}
                            >
                              <Glyph name="server" size={16} tint={colors.muted} />
                              <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
                                <Text
                                  style={{
                                    ...menuItemLabel(),
                                    fontSize: 14,
                                    fontWeight: selectedId() === id ? "600" : "400",
                                  }}
                                >
                                  {choice().host.name}
                                </Text>
                                <Text
                                  style={{
                                    ...menuItemNote(),
                                    fontSize: 12,
                                    color: colors.muted,
                                    numberOfLines: 1,
                                  }}
                                >
                                  {choice().detail}
                                </Text>
                              </View>
                              <View style={{ width: 16 }}>
                                <If when={selectedId() === id}>
                                  <Icon name="check" size={14} tint={colors.text} />
                                </If>
                              </View>
                            </MenuItem>
                          );
                        }}
                      </Each>
                      <Separator />
                      <MenuItem
                        testID="ssh-add"
                        accessibilityLabel={t("新建连接", "New Connection")}
                        ref={(ref) => {
                          if (ref) rows.set("@add", ref);
                        }}
                        onSelect={() => edit()}
                        {...menuItemLook({ style: { height: 30 } })}
                      >
                        <Glyph name="plus" size={16} tint={colors.muted} />
                        <Text style={menuItemLabel()}>{t("新建连接", "New Connection")}</Text>
                      </MenuItem>
                    </Menu>
                  </View>
                }
              >
                <If when={selected() && !selectedId().startsWith("config:")}>
                  <Action
                    testID="ssh-edit"
                    label={t("编辑主机", "Edit host")}
                    onSelect={() => edit(selected())}
                  />
                </If>
                <Action
                  testID="ssh-login-options"
                  label={t("登录方式与路径", "Authentication and path")}
                  checked={manual()}
                  onSelect={() => manual.set(!manual())}
                />
              </ContextMenu>
              <If when={configError()}>
                <Text style={caption()}>
                  {t(
                    "无法读取本机 SSH 配置，仍可手动添加主机。",
                    "SSH config unavailable. You can still add a host manually.",
                  )}
                </Text>
              </If>
            </View>
            <If when={selected() && extra()}>
              <SshAuthFields
                t={t}
                auth={auth}
                busy={p.busy}
                clearError={() => {
                  resetBrowser();
                  p.clearError();
                }}
                submit={connect}
              />
            </If>
          </If>
          <View style={{ gap: 6 }}>
            <Text style={caption()}>{t("文件夹", "Folder")}</Text>
            <BaseButton
              {...field()}
              testID="ssh-browse"
              disabled={p.busy || !!browsing() || !authReady()}
              onPress={browse}
            >
              <If
                when={connecting()}
                else={<Icon name="folder-open" size={16} tint={colors.muted} />}
              >
                <Spinner size={16} tint={colors.muted} />
              </If>
              <Text
                style={{
                  flex: 1,
                  numberOfLines: 1,
                  fontSize: 13,
                  color: path() ? colors.text : colors.muted,
                }}
              >
                {connecting()
                  ? t("连接中…", "Connecting…")
                  : path() || t("选择文件夹", "Select folder")}
              </Text>
              <Icon name="chevron" size={13} tint={colors.muted} />
            </BaseButton>
            <If when={!!browseError()}>
              <View style={row}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <InlineError
                    testID="ssh-folder-error"
                    message={hostError(selected()?.kind, browseError(), t)}
                    detail={browseError()}
                  />
                </View>
                <Button
                  testID="ssh-folder-retry"
                  variant="secondary"
                  size="small"
                  label={t("重试", "Retry")}
                  disabled={p.busy || !authReady()}
                  onPress={browse}
                />
              </View>
            </If>
            <If when={manual()}>
              <Input
                {...inputLook()}
                testID="ssh-path"
                value={path()}
                placeholder="~/projects/app"
                readonly={p.busy}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmit={connect}
                onChange={({ value }) => {
                  revision++;
                  picked(value);
                }}
              />
              <If when={path() && pathError()}>
                <Text style={{ ...note, color: colors.warn }}>{pathError()}</Text>
              </If>
              <If when={recent() && recent() !== path()}>
                <Button
                  testID="ssh-last-folder"
                  variant="ghost"
                  icon="clock"
                  label={recent()}
                  disabled={p.busy}
                  onPress={() => picked(recent())}
                />
              </If>
            </If>
          </View>
          <View style={{ gap: 6 }}>
            <Text style={caption()}>{t("或新建项目", "Or create a project")}</Text>
            <Input
              {...inputLook({ style: { height: 40 } })}
              testID="ssh-project-name"
              readonly={p.busy}
              autoCapitalize="none"
              autoCorrect={false}
              value={project()}
              placeholder={t("项目名称", "Project name")}
              onSubmit={connect}
              onChange={({ value }) => {
                revision++;
                resetBrowser();
                project.set(value);
                if (value) path.set("");
                p.clearError();
              }}
            />
            <If when={projectError()}>
              <Text style={{ ...note, color: colors.warn }}>{projectError()}</Text>
            </If>
          </View>
          <Failure />
        </Scroll>
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            marginTop: 5,
            marginHorizontal: -24,
            paddingHorizontal: 24,
            paddingTop: 12,
            borderTopWidth: 1,
            borderColor: colors.border,
          }}
        >
          <BaseButton
            testID="ssh-connect"
            disabled={!ready()}
            onPress={connect}
            {...buttonLook("primary", {
              style: { width: 88, height: 32, borderRadius: 16 },
              disabled: () => !ready(),
            })}
          >
            <Text style={buttonLabel("primary", { disabled: () => !ready() })}>
              {p.busy ? t("创建中…", "Creating…") : t("创建", "Create")}
            </Text>
          </BaseButton>
        </View>
        <Dialogs />
      </>
    );
  }
}
