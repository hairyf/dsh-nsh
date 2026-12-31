import { actionError } from "../ui/action-error";
import { cleanup, platform, signal, Text, View } from "nsh";
import { sourceTitle, type InstallSource } from "../../shared/engine-recovery";
import { Button as NativeButton, Switch } from "nsh/base";
import {
  Badge,
  Button,
  Card,
  colors,
  Icon,
  Inset,
  plainRow,
  Spinner,
  Tip,
} from "../../components/gallery-ui/index";
import { copyText, PathLabel } from "../../components/native/path-label";
import type { RpcParams, RpcResult } from "../../shared/domain-types";
import { switchHitSlop, switchLook } from "../../components/gallery-ui/look/switch";
import { Choice } from "../features/providers/controls";
import { Field, Page, Note, type PageProps, SettingsRow, translator } from "./layout";

type Report = RpcResult<"runtime/environment">;
const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const mono = { fontFamily: "monospace", fontSize: 12 } as const;

// Never serialize the report itself: paths and proxy credentials are private.
export function environmentSummary(report: Report) {
  const version = (value: string | null) => value?.match(/\bv?\d+(?:\.\d+){1,3}\b/i)?.[0] ?? "—";
  return [
    `App: ${version(report.appVersion)}`,
    ...["DSH", "Node.js", "npm", "pnpm"].map(
      (name) =>
        `${name}: ${version(report.tools.find((tool) => tool.name === name)?.version ?? null)}`,
    ),
  ].join("\n");
}

type EnvironmentProps = PageProps & { writeText?: (value: string) => Promise<string> };

export function EnvironmentPage(p: EnvironmentProps) {
  return (
    <Each of={[p.store.deviceScope()]} key={(device) => device}>
      {() => <DeviceEnvironment {...p} />}
    </Each>
  );
}

function DeviceEnvironment(p: EnvironmentProps) {
  const t = translator(p.store);
  const report = signal<Report | null>(null);
  const proxy = signal("");
  const memory = signal("");
  const busy = signal(false);
  const downloading = signal("");
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const error = signal("");
  const message = signal("");
  const clear = () => {
    error.set("");
    message.set("");
  };
  const sources = () => ({
    system: t("用户环境", "System"),
    managed: t("NSH 托管", "Managed"),
    explicit: t("指定路径", "Explicit"),
    missing: t("未找到", "Missing"),
  });
  const heading = () =>
    ({ color: colors.text, fontSize: 14, fontWeight: "500", lineHeight: 19 }) as const;

  async function load() {
    busy.set(true);
    clear();
    try {
      const result = await p.store.requestAsync<Report>("runtime/environment", {});
      proxy.set(result.proxy);
      memory.set(String(result.memoryMb ?? ""));
      report.set(result);
    } catch {
      error.set(t("无法读取环境信息", "Could not load environment"));
    } finally {
      busy.set(false);
    }
  }
  void load();

  async function testProxy() {
    const address = proxy().trim();
    if (busy() || !address) return;
    busy.set(true);
    clear();
    try {
      await p.store.requestAsync<RpcResult<"runtime/proxyTest">>("runtime/proxyTest", {
        proxy: address,
      });
      if (address === proxy().trim()) message.set(t("代理连接成功", "Proxy connected"));
    } catch {
      if (!disposed && address === proxy().trim())
        actionError(
          "proxy-test",
          t("代理连接失败，请检查地址", "Proxy connection failed. Check the address."),
          t,
        );
    } finally {
      busy.set(false);
    }
  }

  function saveMemory() {
    const size = memory().trim();
    if (size && (!/^\d+$/.test(size) || Number(size) < 256 || Number(size) > 65536)) {
      error.set(
        t(
          "请输入 256–65536 之间的整数或留空使用自动设置",
          "Enter 256–65536 MB or leave blank for automatic memory.",
        ),
      );
      return;
    }
    void save({ memoryMb: size ? Number(size) : null });
  }

  async function save(settings: RpcParams<"runtime/environmentSave">) {
    if (busy() || !report()) return;
    clear();
    const size = memory().trim();
    const tool = Object.entries(settings.commands ?? {}).find(([, enabled]) => enabled)?.[0];
    downloading.set(settings.mode === "managed" ? "mode" : (tool ?? ""));
    busy.set(true);
    try {
      const result = await p.store.requestAsync<Report>("runtime/environmentSave", settings);
      if (disposed) return;
      report.set(result);
      if (proxy().trim() === settings.proxy) proxy.set(result.proxy);
      if ("memoryMb" in settings && memory().trim() === size)
        memory.set(String(result.memoryMb ?? ""));
      message.set(
        settings.mode || settings.commands
          ? t(
              "已保存，适用于新终端和下次引擎启动。",
              "Saved. Applies to new terminals and the next engine start.",
            )
          : t("已保存，下次启动引擎时生效", "Saved. Applies on the next engine start."),
      );
    } catch {
      if (!disposed)
        actionError(
          "environment-save",
          downloading()
            ? t("托管工具安装失败，请重试", "Could not install managed tools. Try again.")
            : t("保存失败，请检查设置后重试", "Could not save. Check your settings and retry."),
          t,
        );
    } finally {
      downloading.set("");
      busy.set(false);
    }
  }

  const muted = () => ({ color: colors.muted, fontSize: 12, lineHeight: 17 });
  const zh = () => p.store.settings().lang === "zh-CN";
  function copy() {
    const current = report();
    if (current)
      void copyText(
        environmentSummary(current),
        zh(),
        p.writeText,
        t("环境信息已复制到剪贴板", "Environment info copied to clipboard"),
      );
  }
  const checking = signal(false);
  const diagnostics = signal<RpcResult<"runtime/doctor"> | null>(null);
  async function diagnose() {
    if (checking()) return;
    checking.set(true);
    clear();
    try {
      diagnostics.set(
        await p.store.requestAsync<RpcResult<"runtime/doctor">>("runtime/doctor", {}),
      );
    } catch {
      if (!disposed)
        actionError("doctor", t("诊断失败，请重试", "Diagnostics failed. Try again."), t);
    } finally {
      checking.set(false);
    }
  }
  const runtime = p.store.runtime;
  const expanded = signal(true);
  return (
    <Page
      id="environment"
      title={t("环境", "Environment")}
      compact={p.compact}
      actions={
        <Button
          icon="copy"
          variant="secondary"
          disabled={!report()}
          label={t("复制环境信息", "Copy environment info")}
          onPress={copy}
        />
      }
    >
      <If when={error() || message()}>
        <Note error={!!error()} text={error() || message()} />
      </If>
      <Card
        flush
        title={t("运行状态与诊断", "Runtime & diagnostics")}
        right={
          <Button
            icon="diagnostics"
            variant="secondary"
            disabled={checking()}
            label={checking() ? t("诊断中…", "Checking…") : t("运行诊断", "Run diagnostics")}
            onPress={() => {
              expanded.set(true);
              void diagnose();
            }}
          />
        }
      >
        <View testID="environment-runtime">
          <SettingsRow first inline label="DeepSeek Harness NSH">
            <View
              tooltip={
                runtime().connected && runtime().serverUrl ? (
                  <Tip label={runtime().serverUrl} placement="bottom" delay={350} />
                ) : undefined
              }
            >
              <Badge label={runtime().connected ? t("已连接", "Connected") : runtime().phase} />
            </View>
          </SettingsRow>
          <If when={runtime().lastError}>
            <Inset>
              <Note error text={runtime().lastError!} />
            </Inset>
          </If>
          <If when={report()}>
            <SettingsRow inline label={t("应用版本与平台", "App version & platform")}>
              <Text style={{ ...mono, color: colors.text }}>
                {[report()?.appVersion, report()?.platform].join(" · ")}
              </Text>
            </SettingsRow>
          </If>
          <If when={diagnostics()}>
            <Inset gap={12}>
              <NativeButton
                expanded={expanded()}
                onPress={() => expanded.set(!expanded())}
                style={row}
              >
                <Icon
                  name={expanded() ? "chevron-down" : "chevron"}
                  tint={colors.muted}
                  size={14}
                />
                <Text style={heading()}>
                  {t("诊断结果", "Diagnostics")} ·{" "}
                  {diagnostics()?.checks.filter((check) => check.ok).length}/
                  {diagnostics()?.checks.length}
                </Text>
              </NativeButton>
              <If when={expanded()}>
                <Each of={diagnostics()?.checks ?? []} key={(item) => item.id}>
                  {(item) => (
                    <View style={row}>
                      <Icon
                        name={item().ok ? "check" : "close"}
                        size={14}
                        tint={item().ok ? colors.up : colors.danger}
                      />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={heading()}>{item().label}</Text>
                        <DiagnosticDetail
                          detail={item().detail}
                          zh={zh()}
                          writeText={p.writeText}
                        />
                        <If when={!item().ok && item().remediation}>
                          <Note text={item().remediation!} />
                        </If>
                      </View>
                    </View>
                  )}
                </Each>
              </If>
            </Inset>
          </If>
        </View>
      </Card>
      <If
        when={report()}
        else={
          <If when={busy()} else={<Button label={t("重试", "Retry")} onPress={load} />}>
            <Note text={t("正在读取环境…", "Loading environment…")} />
          </If>
        }
      >
        <Card flush title={t("网络与内存", "Network & memory")}>
          <SettingsRow
            first
            controlWidth={410}
            label={t("代理地址", "Proxy address")}
            detail={t("用于引擎联网和下载更新", "For engine requests and downloads")}
          >
            <View
              testID="proxy-row"
              style={{ ...row, flexWrap: "wrap", justifyContent: "flex-end" }}
            >
              <View style={{ flexGrow: 1, flexBasis: 120 }}>
                <Field
                  testID="proxy-url"
                  hint="http://127.0.0.1:7890"
                  value={proxy()}
                  change={(value) => {
                    clear();
                    proxy.set(value);
                  }}
                />
              </View>
              <View style={row}>
                <Button
                  variant="secondary"
                  label={t("测试", "Test")}
                  disabled={busy() || !proxy().trim()}
                  onPress={testProxy}
                />
                <Button
                  label={t("保存", "Save")}
                  disabled={busy() || proxy().trim() === report()?.proxy}
                  onPress={() => save({ proxy: proxy().trim() })}
                />
              </View>
            </View>
          </SettingsRow>
          <SettingsRow
            label={t("服务内存上限", "Service memory limit")}
            detail={t(
              "留空自动分配，重启引擎后生效",
              "Leave blank for automatic allocation. Applies after restart.",
            )}
          >
            <View
              testID="memory-row"
              style={{ ...row, flexWrap: "wrap", justifyContent: "flex-end" }}
            >
              <View style={{ flexGrow: 1, flexBasis: 90 }}>
                <Field
                  testID="memory-limit"
                  hint={t("自动", "Auto")}
                  value={memory()}
                  change={(value) => {
                    clear();
                    memory.set(value);
                  }}
                />
              </View>
              <Note text="MB" />
              <Button
                label={t("保存", "Save")}
                disabled={busy() || memory().trim() === String(report()?.memoryMb ?? "")}
                onPress={saveMemory}
              />
            </View>
          </SettingsRow>
          <If when={platform.desktop}>
            <SettingsRow
              label={t("DSH 下载源", "DSH download source")}
              detail={t(
                "用于本机安装和更新。自动模式优先使用独立包，失败时沿用本机 npm 配置。",
                "For local installs and updates. Automatic tries the standalone package, then your npm settings.",
              )}
            >
              <Choice
                settings
                label={t("DSH 下载源", "DSH download source")}
                value={report()?.installSource ?? "auto"}
                items={["auto", "npm", "npmmirror"].map((value) => ({
                  value,
                  title: sourceTitle(value, t),
                }))}
                disabled={busy()}
                change={(value) => void save({ installSource: value as InstallSource | "auto" })}
              />
            </SettingsRow>
          </If>
        </Card>
        <Card flush title={t("工具链", "Toolchain")}>
          <SettingsRow
            first
            label={t("工具链模式", "Toolchain mode")}
            detail={t(
              "自动模式优先使用兼容的用户环境。开启开关可改用 NSH 托管的工具，缺少兼容版本时自动托管。",
              "Auto prefers compatible system tools. Turn on a switch to use a managed tool. Tools without a compatible system version are managed automatically.",
            )}
          >
            <View testID="mode-row" style={row}>
              <If when={downloading() === "mode"}>
                <Spinner size={14} tint={colors.muted} />
              </If>
              <Choice
                settings
                label={t("工具链模式", "Toolchain mode")}
                value={report()?.mode ?? "auto"}
                disabled={busy()}
                items={[
                  { value: "auto", title: t("自动", "Auto") },
                  { value: "managed", title: t("托管", "Managed") },
                ]}
                change={(mode) => {
                  if (mode === "auto" || mode === "managed") void save({ mode });
                }}
              />
            </View>
          </SettingsRow>
          <Each of={report()?.tools ?? []} key={(item) => item.name}>
            {(tool) => {
              const managed = () => tool().managed ?? tool().source === "managed";
              const locked = () => busy() || !tool().canSwitch;
              return (
                <View
                  testID={"environment-tool-" + tool().name}
                  style={{ ...plainRow(), paddingHorizontal: 16, paddingVertical: 14 }}
                >
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ ...row, flexWrap: "wrap" }}>
                      <Text style={heading()}>{tool().name}</Text>
                      <Text style={{ ...mono, color: colors.muted }}>{tool().version}</Text>
                    </View>
                    <View style={row}>
                      <If when={tool().path}>
                        <PathLabel path={tool().path!} zh={zh()} writeText={p.writeText} />
                      </If>
                      <If when={tool().source !== "missing"}>
                        <If when={tool().path}>
                          <Text style={muted()}>·</Text>
                        </If>
                        <Text
                          style={{
                            ...muted(),
                            color: tool().compatible ? colors.muted : colors.danger,
                          }}
                        >
                          {tool().compatible
                            ? t("兼容", "Compatible")
                            : t("不兼容", "Incompatible")}
                        </Text>
                      </If>
                    </View>
                  </View>
                  <If
                    when={downloading() === tool().name}
                    else={<Badge label={sources()[tool().source]} />}
                  >
                    <View style={row}>
                      <Spinner size={14} tint={colors.muted} />
                      <Note text={t("正在下载…", "Downloading…")} />
                    </View>
                  </If>
                  <Switch
                    {...switchLook(managed)}
                    hitSlop={switchHitSlop()}
                    checked={managed()}
                    disabled={locked()}
                    disabledStyle={{ opacity: 0.5 }}
                    accessibilityLabel={t("使用 NSH 托管的 ", "Use managed ") + tool().name}
                    onChange={({ checked }) => void save({ commands: { [tool().name]: checked } })}
                  />
                </View>
              );
            }}
          </Each>
        </Card>
      </If>
    </Page>
  );
}

export function DiagnosticDetail(p: {
  detail: string;
  zh: boolean;
  writeText?: (value: string) => Promise<string>;
}) {
  const path = () =>
    /^(?:[a-z]:[\\/]|[/]|\\\\)/i.test(p.detail) ? p.detail.replace(/ \([^()]*, [^()]*\)$/, "") : "";
  return (
    <If when={path()} else={<Note text={p.detail} />}>
      <PathLabel path={path()} zh={p.zh} writeText={p.writeText} />
      <If when={p.detail !== path()}>
        <Note text={p.detail.slice(path().length).trim()} />
      </If>
    </If>
  );
}
