import { catalog } from "../../registry/catalog";
import { listedPlugins } from "../../registry/plugin-list";
import { tuiManagers } from "../../inject/tui";
import type { TuiPluginAdapter } from "../../inject/tui-types";
import { registeredProviders } from "../../inject/providers";
import {
  computed,
  effect,
  keymap,
  linkedSignal,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  type ScrollRef,
} from "nsh";
import { listRow } from "../../components/gallery-ui/look/surface";
import { buttonLook, buttonLabel } from "../../components/gallery-ui/look/button";
import { Button, Checkbox } from "nsh/base";
import { TuiInput, type TuiInputRef } from "../ui/tui-input";
import { writeClipboard } from "../prompt/clipboard";
import type { DshStore } from "../../shared/app-store";
import type { GatewayState } from "../../shared/contracts/gateway";
import type { ChannelTestResult, RpcResult } from "../../shared/domain-types";
import { cleanText } from "../messages/transcript-model";
import {
  bundleSummary,
  bundleTitle,
  componentSwitch,
  taskRule,
  taskTitle,
  tuiBundles,
  tuiGroup,
  type Manager,
} from "../../shared/management";
import { pluginComponents } from "../../shared/plugin-catalog";
import type { TuiScene } from "../types/navigation";
import { localized } from "../utils/locale";
import { TuiSettingsScene } from "./settings";
import { Onboarding } from "./onboarding";
import { reviewInstall, type InstallReview } from "../../shared/plugin-inspection";
import { CELL_HEIGHT } from "../config";
export { SessionSupervisorScene, SessionTreeScene } from "./sessions";
export { TrajectoryScene } from "./trajectory";

type Action = { label: string; run: () => void; confirm?: boolean };
type Entry = { title: string; detail?: string; actions: Action[]; bundle?: string };
type PairingStatus = "idle" | "busy" | "written" | "requested" | "failed" | "copyFailed";
type ProbeStatus = "busy" | "failed" | RpcResult<"remote/probe">;

// Managers share keyboard navigation and confirmation, but not a local copy
// of service state. A successful mutation always refreshes the native catalog.
type ManagementProps = {
  store: DshStore; scene: () => TuiScene; onBack: () => void;
};

export function TuiManagementScene(props: ManagementProps) {
  // Only the mounted page binds keys, including Escape over a focused input.
  return <If when={props.scene() === "onboarding"} else={
    <If when={props.scene() === "settings"} else={<CatalogScene {...props} />}>
      <TuiSettingsScene store={props.store} onBack={props.onBack} />
    </If>
  }>
    <Onboarding store={props.store} onBack={props.onBack} />
  </If>;
}

type ManagerSlot = NonNullable<TuiPluginAdapter["management"]>;

function CatalogScene(props: ManagementProps) {
  const extension = computed(() =>
    tuiManagers(props.store).find((item) => "plugin:" + item.id === props.scene()),
  );
  const pluginScene = () => props.scene().startsWith("plugin:");
  effect(() => {
    if (pluginScene() && !extension()) untracked(props.onBack);
  });
  return (
    <If when={pluginScene()} else={<ManagerPage {...props} />}>
      <Each
        of={extension() ? [extension()!] : []}
        key={(slot) =>
          JSON.stringify([slot.id, props.store.deviceScope(), props.store.runtime().dshPid])
        }
      >
        {(slot) => <ManagerPage {...props} slot={slot()} />}
      </Each>
    </If>
  );
}

function ManagerPage(props: ManagementProps & { slot?: ManagerSlot }) {
  const custom = props.slot?.create(props.store);
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  const m = () => props.store.management;
  // The same scene host can remain mounted when switching managers.
  const market = linkedSignal((): boolean => { props.scene(); return false; });
  const selectedBundle = linkedSignal(() => { props.scene(); market(); props.store.deviceScope(); return ""; });
  const details = computed(() => selectedBundle() ? m().bundles().find(b => b.name === selectedBundle() && b.enabled) : undefined);
  effect(() => {
    if (selectedBundle() && !details()) selectedBundle.set("");
  });
  const manager = (): Manager | null => {
    const page = props.scene();
    if (page === "plugins") return market() ? "market" : "plugins";
    return page === "schedules" ? page : null;
  };
  m().observe(props.store, manager);
  const error = () => (custom ? custom.error() : manager() ? m().errors()[manager()!] : undefined);
  const busy = () => (custom ? custom.loading() : manager() ? !!m().loading()[manager()!] : false);
  const refresh = () => {
    if (custom) return custom.refresh();
    const page = manager();
    if (page) void m().refresh(page);
    else props.store.refreshBootstrap();
  };
  const pending = linkedSignal((): { title: string; action: Action } | null => {
    props.scene(); props.store.deviceScope(); selectedBundle(); return null;
  });
  const review = linkedSignal((): InstallReview | null => { props.scene(); return null; });
  const devicePage = () => {
    props.store.deviceScope();
    return props.scene() === "devices";
  };
  const pairing = linkedSignal((): PairingStatus => {
    devicePage();
    return "idle";
  });
  const probes = linkedSignal(() => {
    if (devicePage()) props.store.remoteHosts();
    return new Map<string, ProbeStatus>();
  });
  let deviceGeneration = 0;
  effect(() => {
    devicePage();
    return () => {
      deviceGeneration++;
    };
  });
  async function probeHost(id: string) {
    if (probes().get(id) === "busy") return;
    const generation = deviceGeneration;
    const hosts = props.store.remoteHosts();
    probes.update((rows) => new Map(rows).set(id, "busy"));
    const result = await props.store
      .requestAsync<RpcResult<"remote/probe">>("remote/probe", { id })
      .catch(() => null);
    if (generation !== deviceGeneration || hosts !== props.store.remoteHosts()) return;
    probes.update((rows) => new Map(rows).set(id, result ?? "failed"));
  }
  async function pairAndCopy() {
    if (props.scene() !== "devices" || pairing() === "busy") return;
    const generation = deviceGeneration;
    const current = () => generation === deviceGeneration;
    pairing.set("busy");
    const { requestAsync } = props.store;
    try {
      let gateway: GatewayState;
      try {
        gateway = await requestAsync<GatewayState>("remote/gatewayStatus");
      } catch (error) {
        if (!current()) return;
        if (!(error instanceof Error) || !error.message.startsWith("gateway/unavailable"))
          throw error;
        gateway = await requestAsync<GatewayState>("remote/gatewayStart");
      }
      if (!current()) return;
      let pair = gateway.pairing;
      if (!pair || pair.expires <= Date.now()) {
        pair = (await requestAsync<GatewayState>("remote/gatewayPair")).pairing;
      }
      if (!current()) return;
      if (!pair?.link || pair.expires <= Date.now()) {
        pairing.set("failed");
        return;
      }
      const result = await writeClipboard(props.store, pair.link).catch(() => "failed");
      if (current())
        pairing.set(result === "written" || result === "requested" ? result : "copyFailed");
    } catch {
      if (current()) pairing.set("failed");
    }
  }
  const pairingMessage = () => {
    switch (pairing()) {
      case "busy":
        return t("Preparing pairing link…", "正在准备配对链接…");
      case "written":
        return t("Pairing link copied", "配对链接已复制");
      case "requested":
        return t("Pairing link copy requested", "已请求终端复制配对链接");
      case "failed":
        return t("Pairing link unavailable. Press P to retry.", "无法获取配对链接，按 P 重试。");
      case "copyFailed":
        return t("Copy failed. Press P to retry.", "复制失败，按 P 重试。");
      default:
        return "";
    }
  };
  const trusted = signal(false);
  const host = () => `${props.store.runtime().profile}:${props.store.runtime().dshPid}:${props.store.runtime().dshUrl}`;
  let reviewedHost = "";
  let reviewBody: ScrollRef | undefined,
    reviewOffset = 0;
  const scrollReview = (n: number) =>
    reviewBody?.scrollTo({ y: Math.max(0, reviewOffset + n * CELL_HEIGHT), animated: false });
  const values = linkedSignal((): Record<string, string> => {
    props.scene();
    return {};
  });
  const form = linkedSignal((): boolean => {
    props.scene();
    return false;
  });
  const title = () =>
    props.slot
      ? props.slot.title
      : details()
        ? bundleTitle(catalog.display(details()!), props.store.settings().lang)
        : ((
            {
              schedules: t("Schedules", "定时任务"),
              devices: t("Devices", "设备"),
              providers: t("Providers", "提供商"),
              plugins: market() ? t("Plugin market", "插件市场") : t("Plugins", "插件"),
            } as Partial<Record<TuiScene, string>>
          )[props.scene()] ?? "");
  const fields = () =>
    custom?.fields() ??
    (
      {
        devices: ["name", "address"],
        schedules: error() ? [] : ["title", "expression", "timeZone", "prompt"],
        providers: ["name", "baseUrl", "apiKey", "models"],
        plugins: error() || details() ? [] : ["spec"],
      } as Partial<Record<TuiScene, string[]>>
    )[props.scene()] ??
    [];
  const mutate = (method: string, params: Record<string, unknown>) => {
    if (props.store.call(method, params) === null) return false;
    props.store.refreshBootstrap();
    return true;
  };
  const remove = (method: string, params: Record<string, unknown>): Action => ({
    label: t("Remove", "移除"), confirm: true, run: () => mutate(method, params),
  });
  function inspect(spec: string, catalog?: { name: string; version: string }) {
    const data = props.store.call<{ status?: string; problem?: string }>("plugins/inspect", { spec });
    if (!data) return;
    const result = reviewInstall(spec, data, catalog);
    if (!result) {
      const reason = typeof data.problem === "string" && /^[a-z-]+$/.test(data.problem) ? data.problem
        : t("Cannot verify package or version. Nothing was installed.", "无法核对安装包或版本，未安装。");
      props.store.showNotice("plugins/inspect", reason, "error");
      return;
    }
    reviewedHost = host();
    reviewOffset = 0;
    trusted.set(false);
    review.set(result);
  }
  async function install() {
    const item = review();
    if (!item || !trusted()) return;
    trusted.set(false);
    review.set(null);
    if (!props.store.runtime().connected || host() !== reviewedHost || props.store.transcript().running) {
      props.store.showNotice(title(), t("Host changed or a turn is running. Review again when idle.", "主机已变化或有轮次运行中，请在空闲时重新核对。"), "warning");
      return;
    }
    // The UI confirms only this inspected target, not builds, grants or version exemptions.
    if (await m().pluginChange("plugins/install", { spec: item.spec, ...(item.registry ? { registry: item.registry } : {}) })) {
      values.set({}); form.set(false); market.set(false);
    }
  }
  async function save() {
    const data = values();
    if (!fields().length || !fields().every(key => key === "apiKey" || key === "model" || key === "instructions" || data[key]?.trim())) {
      props.store.showNotice(title(), t("Complete the required fields", "请填写必填字段"), "warning");
      return;
    }
    let ok: boolean;
    switch (props.scene()) {
      case "providers": ok = mutate("channels/save", { ...data, models: data.models.split(",").map(s => s.trim()).filter(Boolean) }); break;
      case "devices": ok = mutate("remote/save", data); break;
      case "plugins": inspect(data.spec.trim()); return;
      case "schedules": {
        const sessionId = props.store.activeSessionId();
        ok = await m().saveTask({ title: data.title.trim(), prompt: data.prompt.trim(),
          target: sessionId ? { kind: "session", sessionId } : { kind: "new_once" },
          timing: { kind: "cron", cron: { expression: data.expression.trim(), time_zone: data.timeZone.trim() } } });
        break;
      }
      default:
        if (!custom) return;
        ok = await custom.save(data);
    }
    if (ok) { values.set({}); form.set(false); market.set(false); }
  }
  const entries = computed((): Entry[] => {
    if (custom) return custom.entries();
    const settings = props.store.settings();
    const state = (on: boolean) => on ? t("On", "开启") : t("Off", "关闭");
    const flip = (on: boolean) => on ? t("Disable", "停用") : t("Enable", "启用");
    switch (props.scene()) {
      case "plugins": {
        if (market())
          return listedPlugins(m().market(), m().plugins())
            .map(catalog.display)
            .map((item) => ({
              title: bundleTitle(item, settings.lang),
              detail: `${item.installTarget?.spec ?? item.name}  ${bundleSummary(item, settings.lang)}`,
              actions: !item.installTarget?.spec
                ? []
                : [
                    {
                      label: t("Review", "核对来源"),
                      run: () =>
                        inspect(item.installTarget!.spec, {
                          name: item.name,
                          version: item.installTarget!.version,
                        }),
                    },
                  ],
            }));
        const bundle = details();
        if (bundle)
          return pluginComponents(bundle, m().plugins(), settings.lang).map((component) => {
            const toggle = componentSwitch(m(), bundle, component);
            return {
              title:
                component.title +
                "  " +
                (component.entryId ? state(toggle.enabled) : t("Not loaded", "未加载")),
              detail:
                component.diagnostic ||
                component.readOnlyReason ||
                component.description ||
                component.moduleName,
              actions: toggle.disabled
                ? []
                : [
                    {
                      label: flip(toggle.enabled),
                      confirm: true,
                      run: () => toggle.change(!toggle.enabled),
                    },
                  ],
            };
          });
        const local = m().builtins.local.map((item): Entry => ({
          title: item.id + "  " + state(item.enabled()),
          detail: t("Local extension", "本机扩展"),
          actions: [{ label: flip(item.enabled()), run: () => void item.toggle() }],
        }));
        return tuiBundles(m().bundles(), m().plugins())
          .map(catalog.display)
          .map((b): Entry => {
            const writable = tuiGroup(b) !== "base" && !b.readOnlyReason;
            const actions: Action[] = [];
            const builtin = m().builtins.control(b.name);
            if (builtin)
              actions.push({
                label: builtin.enabled()
                  ? t("Disable local adapter", "停用本机适配")
                  : t("Enable local adapter", "启用本机适配"),
                run: () => void builtin.toggle(),
              });
            if (b.dshNsh)
              actions.push({
                label: t("Install local extension", "安装本机扩展"),
                run: () => void m().localExtensions.install(b),
              });
            if (m().localExtensions.grant(b.name))
              actions.push({
                label: t("Uninstall locally and revoke trust", "卸载本机扩展并撤销信任"),
                confirm: true,
                run: () => void m().localExtensions.revoke(b.name),
              });
            if (b.enabled && b.rows?.length)
              actions.push({
                label: t("Components", "组件"),
                run: () => selectedBundle.set(b.name),
              });
            if (writable)
              actions.push({
                label: flip(b.enabled),
                confirm: true,
                run: () =>
                  void m().pluginChange("plugins/toggleBundle", {
                    name: b.name,
                    enabled: !b.enabled,
                  }),
              });
            if (writable && b.removable)
              actions.push({
                label: t("Remove", "移除"),
                confirm: true,
                run: () => void m().pluginChange("plugins/remove", { name: b.name }),
              });
            return {
              bundle: b.name,
              title: `${bundleTitle(b, settings.lang)}  ${b.version ?? ""}`,
              detail: [
                tuiGroup(b),
                b.name,
                state(b.enabled),
                b.readOnlyReason,
                b.error?.code,
                bundleSummary(b, settings.lang),
              ]
                .filter(Boolean)
                .join("  "),
              actions,
            };
          })
          .concat(local);
      }
      case "providers": {
        const channels = props.store.channels();
        const rows = channels.map((c): Entry => ({
          title: c.name,
          detail: [c.protocol, c.baseUrl, c.models.join(", ")].join("  "),
          actions: [
            {
              label: t("Test", "测试"),
              run: () => {
                const result = props.store.call<ChannelTestResult>("channels/test", { id: c.id });
                if (result)
                  props.store.showNotice(
                    c.name,
                    result.error ?? result.latencyMs + "ms · " + result.discoveredModels.join(", "),
                    result.ok ? "success" : "error",
                  );
              },
            },
            remove("channels/delete", { id: c.id }),
          ],
        }));
        for (const { id, source } of registeredProviders.entries(props.store)) {
          if (source.userDefined() || channels.some((channel) => channel.id === id)) continue;
          const enabled = source.enabled();
          rows.push({
            title: source.name + "  " + state(enabled),
            detail: source.description || id,
            actions:
              !source.setEnabled || source.pending()
                ? []
                : [
                    {
                      label: flip(enabled),
                      confirm: true,
                      run: () => void source.setEnabled?.(!enabled),
                    },
                  ],
          });
        }
        return rows;
      }
      case "devices":
        return props.store.remoteHosts().map((h) => {
          const probe = probes().get(h.id);
          const address = `${h.address}:${h.port}`;
          let detail = h.latencyMs == null ? address : `${address}  ${h.latencyMs}ms`;
          if (probe === "busy") detail = t("Probing…", "正在检测…");
          else if (probe === "failed") detail = t("Probe failed", "检测失败");
          else if (probe)
            detail =
              cleanText(probe.detail).replace(/\s+/g, " ").trim() ||
              t("Probe succeeded", "检测成功");
          return {
            title: h.name,
            detail: probe ? `${detail}  ${address}` : detail,
            actions: [
              {
                label: probe === "failed" ? t("Retry", "重试") : t("Probe", "检测"),
                run: () => void probeHost(h.id),
              },
              remove("remote/delete", { id: h.id }),
            ],
          };
        });
      case "schedules":
        return m()
          .tasks()
          .map((task) => ({
            title: taskTitle(task),
            detail: [taskRule(task), task.status, task.prompt].filter(Boolean).join("  "),
            actions: [
              { label: t("Run now", "立即运行"), confirm: true, run: () => void m().runTask(task) },
              { label: t("Remove", "移除"), confirm: true, run: () => void m().deleteTask(task) },
            ],
          }));
      default:
        return [];
    }
  });
  const escape = () => {
    if (review()) { review.set(null); trusted.set(false); }
    else if (pending()) pending.set(null);
    else if (form()) { form.set(false); values.set({}); }
    else if (details()) {
      const name = selectedBundle();
      selectedBundle.set("");
      row.set(Math.max(0, entries().findIndex(entry => entry.bundle === name)));
    }
    else if (market()) market.set(false);
    else props.onBack();
  };
  const row = linkedSignal((): number => { props.scene(); market(); selectedBundle(); return 0; });
  const column = linkedSignal((): number => { row(); props.scene(); market(); selectedBundle(); return 0; });
  const index = () => Math.min(row(), entries().length - 1);
  const current = () => entries()[index()];
  const actionIndex = () => Math.min(column(), (current()?.actions.length ?? 0) - 1);
  const height = signal(10);
  const visible = computed(() => {
    const start = Math.max(0, Math.min(entries().length - height(), index() - Math.floor(height() / 2)));
    return entries().slice(start, start + height());
  });
  function move(step: number) { row.set(Math.max(0, Math.min(entries().length - 1, index() + step))); }
  function cycle(step: number) {
    const count = current()?.actions.length ?? 0;
    if (count) column.set((actionIndex() + count + step) % count);
  }
  function select(entry?: Entry, action?: Action) {
    if (!entry) return;
    row.set(entries().indexOf(entry));
    if (!action) return;
    column.set(entry.actions.indexOf(action));
    if (action.confirm) pending.set({ title: entry.title, action });
    else action.run();
  }
  const inputs = new Map<string, TuiInputRef>();
  let active = 0;
  function add() {
    if (!fields().length) return;
    active = 0;
    values.set(custom?.defaults() ?? {});
    form.set(true);
  }
  function focus(step: number) {
    const names = fields();
    if (names.length) inputs.get(names[(active + step + names.length) % names.length])?.focus();
  }
  const toggleMarket = () => { if (props.scene() === "plugins") market.update(v => !v); };
  const confirm = () => { const selection = pending(); pending.set(null); selection?.action.run(); };
  effect(() => {
    if (props.store.overlay()) return;
    const opts = { when: "always", overFocused: true, forFocus: true } as const;
    if (review()) return keymap.bind({ escape, space: () => trusted.update(v => !v), enter: install,
      up: () => scrollReview(-1), down: () => scrollReview(1), pageup: () => scrollReview(-5), pagedown: () => scrollReview(5) }, opts);
    if (pending()) return keymap.bind({ escape, enter: confirm }, opts);
    if (form())
      return keymap.bind(
        {
          escape,
          tab: () => focus(1),
          "shift+tab": () => focus(-1),
          enter: () => (active + 1 < fields().length ? focus(1) : save()),
          "mod+s": save,
        },
        opts,
      );
    return keymap.bind(
      {
        escape,
        "mod+l": refresh,
        a: add,
        "mod+n": add,
        m: toggleMarket,
        p: pairAndCopy,
        up: () => move(-1),
        down: () => move(1),
        pageup: () => move(-height()),
        pagedown: () => move(height()),
        home: () => row.set(0),
        end: () => move(entries().length),
        left: () => cycle(-1),
        right: () => cycle(1),
        tab: () => cycle(1),
        "shift+tab": () => cycle(-1),
        enter: () => select(current(), current()?.actions[actionIndex()]),
      },
      opts,
    );
  });
  return (
    <View testID={`tui-${props.slot?.id ?? props.scene()}-scene`} class="flex-1 bg-background px-2">
      <View class="flex-row justify-between">
        <Text class="text-xs font-mono font-bold text-foreground">{title()}</Text>
        <Button focusable={false} onPress={escape}><Text class="text-xs font-mono text-muted-foreground">Esc ↩</Text></Button>
      </View>
      <If when={review()}>
        {(item) => (
          <View testID="tui-plugin-review" class="flex-1">
            <Scroll
              class="flex-1"
              ref={(node) => {
                reviewBody = node;
              }}
              onScroll={(e) => {
                reviewOffset = e.offset.y;
              }}
            >
              <Text class="font-mono text-xs font-bold text-foreground">
                {t("Review plugin installation", "核对插件安装来源")}
              </Text>
              <Text class="font-mono text-xs text-foreground">{`${item().kind} · ${item().spec}`}</Text>
              <If when={item().identity && item().identity !== item().spec}>
                <Text class="font-mono text-xs text-foreground">{item().identity}</Text>
              </If>
              <Text class="font-mono text-xs text-muted-foreground">{`${t("Profile", "配置")}  ${props.store.runtime().profile}  ·  ${item().fromCatalog ? t("Host catalog", "主机目录") : t("Manual source", "手动来源")}`}</Text>
              <Text class="font-mono text-xs text-muted-foreground">{`Registry: ${item().registry ?? t("Host default", "主机默认")}${item().host ? ` · Host: ${item().host}` : ""}`}</Text>
              <Text class="font-mono text-xs text-foreground">
                {item().bundle
                  ? t("Bundle declared", "已声明插件包")
                  : t("Package identity not fully known until fetched", "下载前无法完整确认包身份")}
              </Text>
              <Text class="font-mono text-xs text-foreground">
                {t(
                  "The plugin can run code in this profile. Publisher and permissions are not verified by this client. No new build approvals or permission grants will be sent.",
                  "插件可在此配置中运行代码。客户端未核验发布者，接口未提供权限声明；本次不新增构建脚本批准或权限授权。",
                )}
              </Text>
            </Scroll>
            <Checkbox
              focusable={false}
              testID="tui-plugin-trust"
              checked={trusted()}
              {...listRow()}
              onChange={({ checked }) => trusted.set(checked)}
            >
              <Text>{t("Space · I trust this source", "空格 · 我信任此来源")}</Text>
            </Checkbox>
            <Button focusable={false} onPress={install} disabled={!trusted()} selected={trusted()}>
              <Text>{t("Enter Install   Esc Cancel", "回车安装   Esc 取消")}</Text>
            </Button>
          </View>
        )}
      </If>
      <If when={!!pending()}>
        <Button focusable={false} onPress={confirm}>
          <Text class="text-xs font-mono text-foreground">{`${pending()?.action.label} ${pending()?.title}?  ${t("Enter confirm · Esc cancel", "回车确认 · Esc 取消")}`}</Text>
        </Button>
      </If>
      <If when={!pending() && !review() && form()}>
        <Scroll class="flex-1">
          <If when={props.scene() === "schedules"}>
            <Text class="text-xs font-mono text-muted-foreground">{`${t("Target", "目标")} · ${props.store.activeSessionId() ?? "new_once"}`}</Text>
          </If>
          <Each of={fields()} key={(v) => v}>
            {(key, index) => (
              <View class="flex-row gap-2 items-center">
                <Text class="text-xs font-mono text-muted-foreground">{key()}</Text>
                <TuiInput
                  ref={(node) => {
                    inputs.set(key(), node);
                  }}
                  onFocus={() => {
                    active = index();
                  }}
                  testID={`tui-manager-${key()}`}
                  class="flex-1 text-xs font-mono text-foreground"
                  style={{ height: CELL_HEIGHT }}
                  autoFocus={index() === 0}
                  masked={key() === "apiKey"}
                  value={values()[key()] ?? ""}
                  onChange={({ value }) => values.update((prev) => ({ ...prev, [key()]: value }))}
                />
              </View>
            )}
          </Each>
          <Button
            focusable={false}
            onPress={save}
            {...buttonLook("primary", { style: { alignSelf: "flex-start" } })}
          >
            <Text style={buttonLabel("primary")}>
              {props.scene() === "plugins" ? t("Inspect source", "核对来源") : t("Save", "保存")}
            </Text>
          </Button>
          <Text class="text-xs font-mono text-muted-foreground">{t("Tab Next   Ctrl+S Submit   Esc Cancel", "Tab 下一项   Ctrl+S 提交   Esc 取消")}</Text>
        </Scroll>
      </If>
      <If when={!pending() && !form() && !review()}>
        <View class="flex-row flex-wrap gap-2">
          <If when={custom || manager()}>
            <Button focusable={false} onPress={refresh}>
              <Text class="text-xs font-mono text-foreground">{t("Refresh", "刷新")}</Text>
            </Button>
          </If>
          <If when={fields().length > 0}>
            <Button focusable={false} onPress={add}>
              <Text class="text-xs font-mono text-foreground">{t("[A] Add", "[A] 添加")}</Text>
            </Button>
          </If>
          <If when={props.scene() === "plugins"}>
            <Button focusable={false} onPress={toggleMarket}>
              <Text class="text-xs font-mono text-foreground">
                {market() ? t("[M] Installed", "[M] 已安装") : t("[M] Market", "[M] 市场")}
              </Text>
            </Button>
          </If>
          <If when={props.scene() === "devices"}>
            <Button focusable={false} disabled={pairing() === "busy"} onPress={pairAndCopy}>
              <Text class="text-xs font-mono text-foreground">
                {t("[P] Pair and copy link", "[P] 配对并复制链接")}
              </Text>
            </Button>
          </If>
        </View>
        <If when={props.scene() === "devices" && pairing() !== "idle"}>
          <Text class="text-xs font-mono text-foreground">{pairingMessage()}</Text>
        </If>
        <View
          class="flex-1 overflow-hidden"
          onLayout={({ bounds }) =>
            height.set(Math.max(1, Math.floor(bounds.size.height / (2 * CELL_HEIGHT))))
          }
          onWheel={(e) => move(Math.sign(e.delta.y))}
        >
          <If when={error()}>
            <Text class="text-xs font-mono text-foreground">{error() ?? ""}</Text>
          </If>
          <If when={busy() && entries().length === 0}>
            <Text class="text-xs font-mono text-muted-foreground">{t("Loading…", "加载中…")}</Text>
          </If>
          <If when={!busy() && !error() && entries().length === 0}>
            <Text class="text-xs font-mono text-muted-foreground">
              {t("No entries", "暂无条目")}
            </Text>
          </If>
          <Each of={visible()} key="index">
            {(entry) => (
              <View style={{ height: 2 * CELL_HEIGHT, flexShrink: 0 }}>
                <View class="flex-row gap-2">
                  <Button
                    focusable={false}
                    class="flex-1"
                    selected={entry() === current()}
                    onPress={() => select(entry())}
                  >
                    <Text style={{ numberOfLines: 1 }}>
                      {(entry() === current() ? "❯ " : "  ") + entry().title}
                    </Text>
                  </Button>
                  <Each of={entry().actions} key="index">
                    {(action, i) => (
                      <Button
                        focusable={false}
                        selected={entry() === current() && actionIndex() === i()}
                        onPress={() => select(entry(), action())}
                        {...buttonLook("ghost", {
                          selected: () => entry() === current() && actionIndex() === i(),
                        })}
                      >
                        <Text style={buttonLabel("ghost")}>{action().label}</Text>
                      </Button>
                    )}
                  </Each>
                </View>
                <Text
                  style={{ numberOfLines: 1 }}
                  class="text-xs font-mono text-muted-foreground"
                >{`  ${entry().detail ?? ""}`}</Text>
              </View>
            )}
          </Each>
        </View>
        <Text class="text-xs font-mono text-muted-foreground" style={{ numberOfLines: 1 }}>{`${index() + 1}/${entries().length}  ${t("↑↓ Move   ←→ Action   Enter Select   Ctrl+L Refresh", "↑↓ 移动   ←→ 切换操作   回车选择   Ctrl+L 刷新")}`}</Text>
      </If>
    </View>
  );
}
