import { actionError } from "../ui/action-error";
import { signal, Text, View } from "nsh";
import { Button as NativeButton, Select, Switch } from "nsh/base";
import { Badge, Button, Card, colors, Icon, backdrop } from "../../components/gallery-ui/index";
import { copyText, PathLabel } from "../../components/native/path-label";
import type { RpcResult } from "../../shared/domain-types";
import { switchLook } from "../../components/gallery-ui/look/switch";
import { listboxPopup, listboxPopupStarting, optionClass, OptionRow, Picker } from "../../components/gallery-ui/look/listbox";
import { Field, Page, Note, type PageProps, translator } from "./layout";

type Report = RpcResult<"runtime/environment">;
const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const mono = { fontFamily: "monospace", fontSize: 12 } as const;

// Never serialize the report itself: paths and proxy credentials are private.
export function environmentSummary(report: Report) {
  const version = (value: string | null) => value?.match(/\bv?\d+(?:\.\d+){1,3}\b/i)?.[0] ?? "—";
  return [`App: ${version(report.appVersion)}`, ...["DSH", "Node.js", "npm", "pnpm"].map(name =>
    `${name}: ${version(report.tools.find(tool => tool.name === name)?.version ?? null)}`)].join("\n");
}

export function EnvironmentPage(p: PageProps & { writeText?: (value: string) => Promise<string> }) {
  const t = translator(p.store);
  const report = signal<Report | null>(null);
  const proxy = signal("");
  const memory = signal("");
  const busy = signal(false);
  const error = signal("");
  const message = signal("");
  const clear = () => { error.set(""); message.set(""); };
  const sources = () => ({ system: t("用户环境", "System"), managed: t("NSH 托管", "Managed"), explicit: t("指定路径", "Explicit"), missing: t("未找到", "Missing") });
  const heading = { color: colors.text, fontSize: 14, fontWeight: "500", lineHeight: 19 } as const;


  async function load() {
    busy.set(true);
    clear();
    try {
      const result = await p.store.requestAsync<Report>("runtime/environment", {});
      proxy.set(result.proxy);
      memory.set(String(result.memoryMb ?? ""));
      report.set(result);
    } catch { error.set(t("无法读取环境信息", "Could not load environment")); }
    finally { busy.set(false); }
  }
  void load();

  async function testProxy() {
    const address = proxy().trim();
    if (busy() || !address) return;
    busy.set(true);
    clear();
    try {
      await p.store.requestAsync<RpcResult<"runtime/proxyTest">>("runtime/proxyTest", { proxy: address });
      if (address === proxy().trim()) message.set(t("代理连接成功", "Proxy connected"));
    } catch {
      if (address === proxy().trim()) actionError("proxy-test", t("代理连接失败，请检查地址", "Proxy connection failed. Check the address."), t);
    } finally { busy.set(false); }
  }

  async function save(field: "proxy" | "memoryMb" | "mode", mode?: Report["mode"]) {
    const current = report();
    if (!current || busy()) return;
    clear();
    const size = memory().trim();
    if (field === "memoryMb" && size && (!/^\d+$/.test(size) || Number(size) < 256 || Number(size) > 65536)) {
      error.set(t("请输入 256–65536 之间的整数或留空使用自动设置", "Enter 256–65536 MB or leave blank for automatic memory."));
      return;
    }
    // Save just this row, preserving both the other saved values and any pending edits.
    const settings = {
      mode: mode ?? current.mode,
      proxy: field === "proxy" ? proxy().trim() : current.proxy,
      memoryMb: field === "memoryMb" ? (size ? Number(size) : null) : current.memoryMb,
    };
    busy.set(true);
    try {
      const result = await p.store.requestAsync<Report>("runtime/environmentSave", settings);
      report.set(result);
      if (field === "proxy" && proxy().trim() === settings.proxy) proxy.set(result.proxy);
      if (field === "memoryMb" && memory().trim() === size) memory.set(String(result.memoryMb ?? ""));
      message.set(t("已保存，下次启动引擎时生效", "Saved. Applies on the next engine start."));
    } catch { actionError("environment-save", t("保存失败，请检查设置后重试", "Could not save. Check your settings and retry."), t); }
    finally { busy.set(false); }
  }

  const width = signal(p.compact ? 360 : 760);
  const narrow = () => width() < 600;
  const setting = () => ({ ...(narrow() ? { gap: 8 } : { ...row, justifyContent: "space-between" as const }) });
  const muted = () => ({ color: colors.muted, fontSize: 12, lineHeight: 17 });
  const modeOpen = signal(false);
  const auto = () => t("自动（优先用户环境）", "Auto (prefer user environment)");
  const managed = () => t("托管", "Managed");
  const zh = () => p.store.settings().lang === "zh-CN";
  function copy() {
    const current = report();
    if (current) void copyText(environmentSummary(current), zh(), p.writeText, t("环境信息已复制到剪贴板", "Environment info copied to clipboard"));
  }
  const checking = signal(false);
  const diagnostics = signal<RpcResult<"runtime/doctor"> | null>(null);
  async function diagnose() {
    if (checking()) return;
    checking.set(true);
    clear();
    try { diagnostics.set(await p.store.requestAsync<RpcResult<"runtime/doctor">>("runtime/doctor", {})); }
    catch { actionError("doctor", t("诊断失败，请重试", "Diagnostics failed. Try again."), t); }
    finally { checking.set(false); }
  }
  async function setCommand(name: string, enabled: boolean) {
    const current = report();
    if (!current || busy()) return;
    busy.set(true);
    clear();
    try {
      report.set(await p.store.requestAsync<Report>("runtime/environmentSave", { commands: { [name]: enabled } }));
    } catch { actionError("environment-save", t("命令设置保存失败", "Could not save command setting"), t); }
    finally { busy.set(false); }
  }
  const runtime = p.store.runtime;
  const expanded = signal(true);
  return <Page id="environment" title={t("环境", "Environment")} compact={p.compact}
    actions={<Button icon="copy" variant="secondary" disabled={!report()} label={t("复制环境信息", "Copy environment info")} onPress={copy} />}>
    <If when={error() || message()}><Note error={!!error()} text={error() || message()} /></If>
    <Card title={t("运行状态与诊断", "Runtime & diagnostics")}>
      <View testID="environment-runtime" onLayout={({bounds}) => width.set(bounds.size.width)} style={{ gap: 12 }}>
        <View style={setting()}>
          <View style={{ gap: 4, flexShrink: 1 }}>
            <View style={{ ...row, gap: 10, flexWrap: "wrap" }}>
              <Text style={heading}>DeepSeek Harness</Text>
              <Badge label={runtime().connected ? t("已连接", "Connected") : runtime().phase} />
            </View>
            <Note text={[runtime().profile, runtime().serverUrl].filter(Boolean).join(" · ")} />
          </View>
          <Button icon="diagnostics" variant="secondary" disabled={checking()} label={checking() ? t("诊断中…", "Checking…") : t("运行诊断", "Run diagnostics")} onPress={() => { expanded.set(true); void diagnose(); }} />
        </View>
        <If when={runtime().lastError}><Note error text={runtime().lastError!} /></If>
        <If when={report()}><View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap" }}>
          <Note text={t("应用版本与平台", "App version & platform")} />
          <Text style={{ ...mono, color: colors.text }}>{[report()?.appVersion, report()?.platform].join(" · ")}</Text>
        </View></If>
        <If when={diagnostics()}>
          <NativeButton expanded={expanded()} onPress={() => expanded.set(!expanded())} style={row}>
            <Icon name={expanded() ? "chevron-down" : "chevron"} tint={colors.muted} size={14} />
            <Text style={heading}>{t("诊断结果", "Diagnostics")} · {diagnostics()?.checks.filter(check => check.ok).length}/{diagnostics()?.checks.length}</Text>
          </NativeButton>
          <If when={expanded()}>
            <Each of={diagnostics()?.checks ?? []} key={item => item.id}>{item =>
              <View style={row}>
                <Icon name={item().ok ? "check" : "close"} size={14} tint={item().ok ? colors.muted : colors.danger} />
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={heading}>{item().label}</Text>
                  <DiagnosticDetail detail={item().detail} zh={zh()} writeText={p.writeText} />
                  <If when={!item().ok && item().remediation}><Note text={item().remediation!} /></If>
                </View>
              </View>}
            </Each>
          </If>
        </If>
      </View>
    </Card>
    <If when={report()} else={<If when={busy()} else={<Button label={t("重试", "Retry")} onPress={load} />}><Note text={t("正在读取环境…", "Loading environment…")} /></If>}>
      <Card title={t("网络与内存", "Network & memory")}>
        <View style={{ gap: 16 }}>
          <View testID="proxy-row" style={setting()}>
            <View style={{ gap: 3, flexShrink: 1 }}>
              <Text style={heading}>{t("代理地址", "Proxy address")}</Text>
              <Text style={muted()}>{t("用于引擎联网和下载更新", "For engine requests and downloads")}</Text>
            </View>
            <View style={{ ...row, width: narrow() ? "100%" : 410 }}>
              <View style={{ flex: 1 }}><Field testID="proxy-url" hint="http://127.0.0.1:7890" value={proxy()} change={value => { clear(); proxy.set(value); }} /></View>
              <Button variant="secondary" label={t("测试", "Test")} disabled={busy() || !proxy().trim()} onPress={testProxy} />
              <Button label={t("保存", "Save")} disabled={busy() || proxy().trim() === report()?.proxy} onPress={() => save("proxy")} />
            </View>
          </View>
          <View testID="memory-row" style={setting()}>
            <View style={{ gap: 3, flexShrink: 1 }}>
              <Text style={heading}>{t("服务内存上限", "Service memory limit")}</Text>
              <Text style={muted()}>{t("留空自动分配，重启引擎后生效", "Leave blank for automatic allocation. Applies after restart.")}</Text>
            </View>
            <View style={row}>
              <View style={{ width: 105 }}><Field testID="memory-limit" hint={t("自动", "Auto")} value={memory()} change={value => { clear(); memory.set(value); }} /></View>
              <Note text="MB" />
              <Button label={t("保存", "Save")} disabled={busy() || memory().trim() === String(report()?.memoryMb ?? "")} onPress={() => save("memoryMb")} />
            </View>
          </View>
        </View>
      </Card>
      <Card title={t("工具链", "Toolchain")}>
        <View testID="mode-row" style={setting()}>
          <View style={{ gap: 3, flexShrink: 1 }}>
            <Text style={heading}>{t("工具链模式", "Toolchain mode")}</Text>
            <Text style={muted()}>{t("自动模式优先使用兼容的系统工具，缺失时由 NSH 补齐。", "Auto uses compatible system tools and installs missing ones privately.")}</Text>
          </View>
          <Select items={[{ value: "auto", title: auto() }, { value: "managed", title: managed() }]}
            value={report()?.mode ?? "auto"} disabled={busy()} accessibilityLabel={t("工具链模式", "Toolchain mode")}
            onChange={({ value }) => { if (value === "auto" || value === "managed") void save("mode", value); }}
            onOpenChange={({ open }) => modeOpen.set(open)} offset={4} margin={8} align="end"
            popupStyle={listboxPopup()} popupStartingStyle={listboxPopupStarting()} backdropStyle={backdrop()} itemClass={optionClass}
            trigger={<Picker title={report()?.mode === "auto" ? auto() : managed()} open={modeOpen()} />}
            renderItem={item => <OptionRow item={item} />} />
        </View>
        <Note text={t("开关仅控制新建 NSH 终端中的托管命令，不修改系统环境。", "Switches expose managed commands in new NSH terminals only.")} />
        <Each of={report()?.tools ?? []} key={item => item.name}>{tool => {
          const enabled = () => tool().source === "managed" && tool().compatible && (report()?.commands?.[tool().name] ?? false);
          const look = switchLook(enabled);
          return (
          <View style={{ ...row, borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, gap: 10 }}>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={{ ...row, flexWrap: "wrap" }}>
                <Text style={heading}>{tool().name}</Text>
                <Text style={{ ...mono, color: colors.muted }}>{tool().version}</Text>
              </View>
              <View style={row}>
                <If when={tool().path}><PathLabel path={tool().path!} zh={zh()} writeText={p.writeText} /></If>
                <If when={tool().source !== "missing"}>
                  <If when={tool().path}><Text style={muted()}>·</Text></If>
                  <Text style={{ ...muted(), color: tool().compatible ? colors.muted : colors.danger }}>{tool().compatible ? t("兼容", "Compatible") : t("不兼容", "Incompatible")}</Text>
                </If>
              </View>
            </View>
            <Badge label={sources()[tool().source]} />
            <Switch checked={enabled()} disabled={busy() || tool().source !== "managed" || !tool().compatible}
              accessibilityLabel={t("启用 ", "Enable ") + tool().name} onChange={({ checked }) => void setCommand(tool().name, checked)}
              trackClass={look.trackClass} trackStyle={look.trackStyle} thumbClass={look.thumbClass} thumbStyle={look.thumbStyle} />
          </View>);
        }}</Each>
      </Card>
    </If>
  </Page>;
}

export function DiagnosticDetail(p: { detail: string; zh: boolean; writeText?: (value: string) => Promise<string> }) {
  const path = () => /^(?:[a-z]:[\\/]|[/]|\\\\)/i.test(p.detail) ? p.detail.replace(/ \([^()]*, [^()]*\)$/, "") : "";
  return <If when={path()} else={<Note text={p.detail} />}>
    <PathLabel path={path()} zh={p.zh} writeText={p.writeText} />
    <If when={p.detail !== path()}><Note text={p.detail.slice(path().length).trim()} /></If>
  </If>;
}
