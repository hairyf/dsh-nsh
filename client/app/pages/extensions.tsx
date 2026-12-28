import { mirrorUrl, normalizeRegistry } from "../../shared/plugin-inspection";
import { PluginUpdateDialog } from "./plugin-update";
import type { PluginUpdate } from "../../shared/management";
import { DialogNotice, showAppNotice } from "../ui/notice-toast";
import { createFilePicker, FilePickerDialog, storePickerSource } from "../ui/file-picker";
import { catalog } from "../../../plugins/adapt/catalog";
import { PathLabel } from "../../components/native/path-label";
import { Clipboard, computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { Button as NativeButton, Dialog, Input, Menu } from "nsh/base";
import {
  alpha, backdrop, Badge, Button, Card, colors, dialogCard, dialogText, dialogTitle,
  fieldText, Icon, inputLook, isDark, menuPopup, Section, Segmented, Spinner,
} from "../../components/gallery-ui/index";
import type { Bundle, McpDraft, McpField, McpImportResult, McpServer, McpSource } from "../../shared/contracts/management";
import { bundleSummary, bundleTitle, mcpDraft } from "../../shared/management";
import { appPlugins, getActiveAppPlugins, isAppPackageVisible } from "../../../plugins/adapt/app";
import { Action, Separator, Tool } from "../features/sessions/controls";
import { Actions, Entry, Field, Note, type PageProps, Preference, Remove, Save, translator } from "./layout";

type PluginTab = "market" | "installed";
type PluginFilter = "all" | "official" | "enabled";
type PluginGroupId = "adapted" | "official" | "experimental" | "extra" | "base";


function pluginGroupOf(b: Bundle): PluginGroupId {
  if (catalog.adapted(b.name)) return "adapted";
  if (b.name.includes("experimental") || b.name.includes("timeline")) return "experimental";
  if (b.official) return "official";
  if (!b.name.startsWith("@deepseek-ai/")) return "extra";
  return "base";
}

function pairRows<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return rows;
}

export function Plugins(p: PageProps & {configuration?: () => string; configure?: (name: string) => void}) {
  const s = p.store, m = s.management, t = translator(s);
  const tab = signal<PluginTab>("market");
  const filter = signal<PluginFilter>("all");
  const query = signal("");
  const detail = signal("");
  const update = signal<PluginUpdate | null>(null);
  const listWidth = signal(960);
  const installOpen = signal(false);
  const installSpec = signal("");
  const directoryPicker = createFilePicker(t);
  const localSpec = signal(false);
  const copiedError = signal(false);
  const expandedGroups = signal<Partial<Record<PluginGroupId, boolean>>>({});
  const scope = () => tab() === "market" ? "market" : "plugins";
  m.observe(s, () => "plugins");
  m.observe(s, () => "market");
  const lang = () => s.settings().lang;
  const installedSet = computed(() => new Set(m.bundles().filter(b => b.installed).map(b => b.name)));
  const iconFor = (name: string) => appPlugins.find(a => a.meta.packageName === name);
  function settingsFor(name: string) {
    if (m.incompatiblePlugins()[name]) return;
    const config = iconFor(name)?.configuration;
    if (config?.bundled) return config;
    return config && installedSet().has(name) && getActiveAppPlugins(s).some(a => a.meta.packageName === name) ? config : undefined;
  }
  const selected = computed(() => settingsFor(p.configuration?.() ?? ""));
  const searchFocused = signal(false);
  effect(() => {
    if (!searchFocused() || !query() || installOpen() || selected() || update()) return;
    return keymap.bind("escape", () => query.set(""), { when: "always", overFocused: true });
  });
  const marketRows = computed(() => catalog.market(m.bundles(), m.market()));
  const updateTitle = () => {
    const name = update()?.name ?? "";
    const row = marketRows().find((item) => item.name === name);
    return row ? bundleTitle(row, lang()) : name;
  };
  const allRows = computed(() => {
    const source = tab() === "market" ? marketRows() : m.bundles().filter(b => b.installed).map(catalog.display);
    const q = query().trim().toLowerCase();
    const f = filter();
    return source.filter(b => {
      if (!isAppPackageVisible(b.name)) return false;
      if (f === "official" && !b.official) return false;
      if (f === "enabled" && !b.enabled) return false;
      if (!q) return true;
      return catalog.matches(b, q, bundleTitle(b, lang()), bundleSummary(b, lang()));
    });
  });
  const groupMeta: Record<PluginGroupId, { title: () => string; desc: () => string }> = {
    adapted: {
      title: () => t("DSH NSH 适配", "DSH NSH Adapted"),
      desc: () => t("已内置原生界面适配的推荐插件，安装后自动挂载对应入口。", "Recommended plugins with built-in native UI adapters."),
    },
    official: {
      title: () => t("官方扩展", "Official Extensions"),
      desc: () => t("由 DeepSeek 官方提供并维护的功能插件。", "Official extensions maintained by DeepSeek."),
    },
    experimental: {
      title: () => t("实验功能", "Experimental"),
      desc: () => t("正在演进中的实验性能力与工具包。", "Experimental capabilities and tool bundles."),
    },
    extra: {
      title: () => t("社区与扩展", "Community & Extra"),
      desc: () => t("第三方或自定义安装的扩展插件。", "Third-party or custom installed extensions."),
    },
    base: {
      title: () => t("基础插件", "Core Bundles"),
      desc: () => t("支撑运行时和工作区体验的基础插件包。", "Core bundles supporting the runtime and workspace."),
    },
  };
  const groupOrder: PluginGroupId[] = ["adapted", "official", "experimental", "extra", "base"];
  const groups = computed(() => {
    const rows = allRows();
    return groupOrder
      .map(id => ({ id, items: rows.filter(b => pluginGroupOf(b) === id) }))
      .filter(g => g.items.length > 0);
  });
  const entries = (name: string) => {
    const bundle = m.bundles().find(b => b.name === name);
    return m.plugins().filter(plugin => bundle?.rows?.some(row => row.entryId === plugin.entryId));
  };
  const refreshAll = () => {
    void m.refresh("plugins", s.runtime().connected);
    void m.refresh("market", s.runtime().connected);
  };
  const toggleGroup = (id: PluginGroupId) => {
    expandedGroups.update(prev => ({ ...prev, [id]: !prev[id] }));
  };
  const inspectError = signal(""), recovering = signal(false), done = signal(false);
  const checking = signal(false), registry = signal(""), custom = signal(""), choices = signal<string[]>([]);
  const reviewed = signal<Awaited<ReturnType<typeof m.inspectPlugin>>>(null);
  const target = signal<{ name: string; version: string } | undefined>(undefined);
  const activeScope = signal<{ current: () => boolean } | null>(null);
  const visible = () => installOpen() && !!activeScope()?.current();
  const installing = () => m.busy(installSpec().trim());
  const source = () => registry() === "custom" ? normalizeRegistry(custom().trim()) : registry();
  const registryTitle = (url: string) => url === "custom" ? t("自定义地址", "Custom address") :
    url === "https://registry.npmmirror.com/" ? t("中国大陆镜像源", "Mainland China mirror") :
    url === "https://registry.npmjs.org/" ? t("npm 官方源", "Official npm registry") : url || t("默认安装源", "Default registry");
  const editInstall = () => {
    reviewed.set(null);
    done.set(false);
    inspectError.set("");
    copiedError.set(false);
    m.clearInstallState();
  };
  const selectPluginDirectory = async () => {
    const scope = activeScope();
    const current = () => visible() && activeScope() === scope && !checking() && !target() && !recovering();
    if (!current()) return;
    const [path] = await directoryPicker.pick({
      ...storePickerSource(s, localSpec() ? installSpec() : undefined, current),
      title: t("选择插件目录", "Choose plugin folder"), mode: "directory",
    }).catch(() => {
      if (current()) inspectError.set(t("无法选择目录，请检查访问权限。", "Cannot choose a folder. Check access permissions."));
      return [];
    });
    if (!path || !current()) return;
    localSpec.set(true);
    installSpec.set(path);
    editInstall();
  };
  const runInstall = async () => {
    const spec = installSpec().trim(), scope = activeScope(), selectedSource = source();
    if (!spec || !visible() || done() || installing() || checking() || selectedSource === undefined) return;
    // Local specs accepted by plugins/inspect must originate in the directory picker.
    if (!localSpec() && /^(?:file:|link:|[a-z]:[\\/]|[\\/]|\.{1,2}(?:[\\/]|$)|~[\\/])/i.test(spec)) {
      inspectError.set(t("请使用目录选择器选择插件目录。", "Use the folder picker to choose a plugin folder."));
      return;
    }
    const isCurrent = () => visible() && scope === activeScope();
    const review = reviewed();
    if (review) {
      if (!review.current()) return;
      const ok = await m.installPlugin(review, spec);
      if (!isCurrent()) return;
      if (ok) done.set(true);
      else {
        reviewed.set(null);
        if (m.installError()) showAppNotice(t("插件安装失败，请查看详细信息。", "Plugin installation failed. See details."), "", "error");
      }
      return;
    }
    checking.set(true);
    editInstall();
    try {
      const result = await m.inspectPlugin(spec, selectedSource, target());
      if (!isCurrent()) return;
      if (!result) throw new Error(t("无法核对安装包或版本，未安装。", "Cannot verify package or version. Nothing was installed."));
      reviewed.set(result);
    } catch (error) {
      if (isCurrent()) inspectError.set(error instanceof Error ? error.message : String(error));
    } finally {
      if (isCurrent()) checking.set(false);
    }
  };
  const closeInstall = () => {
    if (!installOpen()) return;
    directoryPicker.cancel();
    installOpen.set(false);
    if (installing()) m.cancelInstall();
  };
  const openInstallModal = async (item?: Bundle) => {
    const pending = m.pendingInstall();
    if (pending?.update) {
      update.set(pending.update);
      return;
    }
    if (pending) {
      if (activeScope()?.current() && installSpec().trim() === pending.key) {
        installOpen.set(true);
        return;
      }
      const resumed = { current: pending.current };
      activeScope.set(resumed);
      localSpec.set(pending.review.kind === "path");
      installSpec.set(pending.key);
      registry.set(pending.review.registry ?? "");
      reviewed.set({ ...pending.review, registry: pending.review.registry, current: pending.current });
      checking.set(false);
      installOpen.set(true);
      const ok = await pending.result;
      if (activeScope() === resumed && visible()) {
        done.set(ok);
        if (!ok) reviewed.set(null);
      }
      return;
    }
    const scope = { current: m.installScope() };
    if (!scope.current()) {
      showAppNotice(t("未连接设备", "Device disconnected"), "", "error");
      return;
    }
    const remember = !item && !target() && activeScope()?.current() ? registry() : undefined;
    activeScope.set(scope);
    recovering.set(false);
    localSpec.set(false);
    installSpec.set(item?.installTarget?.spec ?? "");
    target.set(item?.installTarget ? { name: item.name, version: item.installTarget.version } : undefined);
    editInstall();
    registry.set(""); if (remember !== "custom") custom.set(""); choices.set([]);
    installOpen.set(true);
    checking.set(true);
    const offered = await m.registries().catch(() => [""]);
    if (!visible() || scope !== activeScope()) return;
    choices.set(offered);
    registry.set(remember !== undefined && (remember === "custom" || offered.includes(remember)) ? remember : offered[0] ?? "");
    checking.set(false);
    if (item) void runInstall();
  };
  const renderCard = (item: () => Bundle) => {
    const activeItem = () => m.bundles().find(b => b.name === item().name) ?? item();
    const isInstalled = () => activeItem().installed || installedSet().has(item().name);
    const incompatible = () => !!m.incompatiblePlugins()[item().name];
    const offer = () => m.pluginUpdates()[item().name];
    const dim = () => (incompatible() ? 0.48 : 1);
    const reason = () => t("与当前 DSH 版本不兼容", "Incompatible with this DSH version");
    const config = computed(() => p.configure ? settingsFor(item().name) : undefined);
    const configured = computed(() => config()?.configured?.(s));
    const openSettings = () => p.configure?.(item().name);
    const chipLabel = () => configured() === undefined ? t("设置", "Settings") : configured() ? t("已配置", "Configured") : t("未配置", "Not configured");
    const isBusy = () => m.busy(item().name) || (!!item().installTarget?.spec && m.busy(item().installTarget!.spec));
    return (
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            paddingVertical: 10,
            paddingHorizontal: 10,
            borderRadius: 12,
          }}
          hoverStyle={{ backgroundColor: alpha(colors.text, 0.04) }}
        >
          <NativeButton
            style={{
              flexGrow: 1,
              flexShrink: 1,
              flexBasis: 158,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              minWidth: 0,
              opacity: dim(),
            }}
            testID={`plugin-item-${item().name}`} disabled={!config()}
            accessibilityLabel={bundleTitle(item(), lang())}
            onPress={config() ? openSettings : undefined}>
          <View style={{
            width: 36, height: 36, borderRadius: 10, flexShrink: 0,
            backgroundColor: alpha(colors.text, 0.06), alignItems: "center", justifyContent: "center",
          }}>
            {iconFor(item().name)?.renderIcon?.({size:19,tint:colors.text}) ?? <Icon name={iconFor(item().name)?.meta.icon ?? "puzzle"} size={19} tint={colors.text} />}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
              <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                {bundleTitle(item(), lang())}
              </Text>
                <If when={isInstalled() && !activeItem().enabled && !incompatible()}>
                  <Badge label={t("已禁用", "Disabled")} />
                </If>
            </View>
            <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                {incompatible()
                  ? reason()
                  : bundleSummary(item(), lang()) ||
                    item().version ||
                    item().installTarget?.version ||
                    item().name}
              </Text>
            </View>
          </NativeButton>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" }}>
            <If when={!!offer()}>
              <NativeButton
                testID={`plugin-update-${item().name}`}
                accessibilityLabel={bundleTitle(item(), lang()) + " · " + t("更新", "Update")}
                style={{ justifyContent: "center", minHeight: 36 }}
                onPress={() => update.set(offer())}
              >
                <Badge tone="accent" label={t("更新", "Update")} />
              </NativeButton>
            </If>
            <If when={!!config()?.configured}>
              <NativeButton
                testID={`plugin-settings-${item().name}`}
                accessibilityLabel={`${bundleTitle(item(), lang())} · ${chipLabel()}`}
                style={{ justifyContent: "center", minHeight: 36 }}
                onPress={openSettings}
              >
                <Badge
                  tone={configured() === undefined ? "neutral" : configured() ? "accent" : "warn"}
                  label={chipLabel()}
                />
              </NativeButton>
            </If>
            <View style={{ opacity: dim() }}>
              <If
                when={isBusy()}
                else={
                  <If
                    when={isInstalled()}
                    else={
                      <If when={!!item().installTarget?.spec}>
                        <Tool
                          name="plus"
                          label={t("安装", "Install")}
                          onPress={() => void openInstallModal(item())}
                        />
                      </If>
                    }
                  >
                    <Menu
                      align="end"
                      margin={8}
                      offset={4}
                      {...menuPopup({ minWidth: 160 })}
                      trigger={
                        <Tool
                          testID={`plugin-menu-${item().name}`}
                          name="more-vertical"
                          label={t("操作", "Actions")}
                        />
                      }
                    >
                      <If
                        when={!activeItem().readOnlyReason && !catalog.embedded(activeItem().name)}
                      >
                        <Action
                          label={activeItem().enabled ? t("禁用", "Disable") : t("启用", "Enable")}
                          disabled={incompatible() && !activeItem().enabled}
                          onSelect={() =>
                            void m.pluginChange(
                              "plugins/toggleBundle",
                              { name: activeItem().name, enabled: !activeItem().enabled },
                              activeItem().name,
                            )
                          }
                        />
                      </If>
                      <Action
                        label={
                          detail() === item().name
                            ? t("收起详情", "Hide details")
                            : t("查看详情", "View details")
                        }
                        onSelect={() => detail.set(detail() === item().name ? "" : item().name)}
                      />
                      <If
                        when={
                          activeItem().removable &&
                          !activeItem().readOnlyReason &&
                          !catalog.embedded(activeItem().name)
                        }
                      >
                        <Separator />
                        <Action
                          danger
                          label={t("移除", "Remove")}
                          onSelect={() =>
                            void m.pluginChange(
                              "plugins/remove",
                              { name: activeItem().name },
                              activeItem().name,
                            )
                          }
                        />
                      </If>
                    </Menu>
                  </If>
                }
              >
                <View
                  style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}
                >
                  <Spinner size={16} tint={colors.muted} />
                </View>
              </If>
            </View>
          </View>
        </View>
        <If when={detail() === item().name}>
          <View style={{
            marginLeft: 58, marginRight: 10, padding: 10, borderRadius: 10, gap: 6,
            backgroundColor: alpha(colors.text, 0.04),
          }}>
            <Note text={activeItem().installTarget?.spec ?? activeItem().name} />
            <If when={incompatible()}>
              <Note text={reason()} />
            </If>
            <If when={activeItem().readOnlyReason}><Note text={activeItem().readOnlyReason!} /></If>
            <If when={activeItem().error}><Note error text={[activeItem().error?.code, activeItem().error?.diagnostic].filter(Boolean).join(" · ")} /></If>
            <If when={isInstalled()}>
              <Each of={entries(activeItem().name)} key={row => row.entryId}>{row =>
                  <If
                    when={
                      !incompatible() &&
                      !row().readOnlyReason &&
                      !activeItem().readOnlyReason &&
                      !catalog.embedded(row().moduleName)
                    }
                    else={
                  <Note text={[row().moduleName, row().readOnlyReason ?? activeItem().readOnlyReason ?? row().fiberPhase].filter(Boolean).join(" · ")} />
                }>
                  <Preference label={[row().moduleName, row().fiberPhase].filter(Boolean).join(" · ")} value={row().enabled}
                    change={enabled => void m.pluginChange("plugins/toggle", { id: row().entryId, enabled }, activeItem().name)} />
                </If>
              }</Each>
            </If>
          </View>
        </If>
      </View>
    );
  };
  return (
    <If when={!selected()} else={
      <Each of={selected() ? [selected()!] : []} key={() => p.configuration?.() ?? ""}>{config => {
        const Settings = config().render;
        return <Settings store={s} compact={p.compact} back={() => p.configure?.("")} />;
      }}</Each>
    }>
    <Scroll testID="plugins-page" style={{ flex: 1, backgroundColor: colors.background }}
      contentStyle={{ paddingHorizontal: p.compact ? 16 : 32, paddingTop: p.compact ? 14 : 28, paddingBottom: 40 }}>
        <View
          style={{ width: "100%", maxWidth: 960, alignSelf: "center", gap: 18 }}
          onLayout={({ bounds }) => listWidth.set(bounds.size.width)}
        >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>{t("插件", "Plugins")}</Text>
          <View style={{
            flexDirection: "row", alignItems: "center", padding: 3, borderRadius: 18,
            backgroundColor: alpha(colors.text, 0.06), borderWidth: 0.5, borderColor: colors.line,
          }}>
            <Each of={[
              { id: "market" as PluginTab, label: t("插件市场", "Market") },
              { id: "installed" as PluginTab, label: t("已安装", "Installed") },
            ]} key={x => x.id}>{x => {
              const active = () => tab() === x().id;
              return (
                <NativeButton role="tab" testID={`plugins-tab-${x().id}`} selected={active()}
                  onPress={() => { tab.set(x().id); detail.set(""); }}
                  style={{
                    height: 28, paddingHorizontal: 14, borderRadius: 14, justifyContent: "center",
                    backgroundColor: active() ? colors.surface : "transparent",
                  }}
                  hoverStyle={active() ? undefined : { backgroundColor: alpha(colors.text, 0.05) }}>
                  <Text style={{ fontSize: 13, fontWeight: active() ? "600" : "500", color: active() ? colors.text : colors.muted }}>
                    {x().label}
                  </Text>
                </NativeButton>
              );
            }}</Each>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{
            flex: 1, flexDirection: "row", alignItems: "center", gap: 8, height: 36,
            paddingHorizontal: 14, borderRadius: 18, borderWidth: 0.5, borderColor: colors.line,
            backgroundColor: colors.surface,
          }}>
            <Icon name="search" size={16} tint={colors.muted} />
            <Input testID="plugins-search" value={query()} placeholder={t("搜索插件名称", "Search plugin names")}
              accessibilityLabel={t("搜索插件名称", "Search plugin names")}
              onFocus={() => searchFocused.set(true)} onBlur={() => searchFocused.set(false)}
              onChange={({ value }) => query.set(value)}
              style={{ ...fieldText({ inWell: true }), flex: 1 }} />
            <If when={query().length > 0}>
              <Tool compact name="close" label={t("清除插件搜索", "Clear plugin search")} onPress={() => query.set("")} />
            </If>
          </View>
          <Menu align="end" margin={8} offset={4} {...menuPopup({ minWidth: 160 })} trigger={
            <NativeButton testID="plugins-filter" accessibilityLabel={t("筛选与刷新", "Filter and refresh")}
              style={{
                width: 36, height: 36, borderRadius: 18, borderWidth: 0.5, borderColor: colors.line,
                backgroundColor: colors.surface, alignItems: "center", justifyContent: "center",
              }}
              hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}>
              <Icon name="sliders" size={16} tint={filter() === "all" ? colors.muted : colors.text} />
            </NativeButton>
          }>
            <Action label={t("全部", "All")} checked={filter() === "all"} onSelect={() => filter.set("all")} />
            <Action label={t("仅官方", "Official only")} checked={filter() === "official"} onSelect={() => filter.set("official")} />
            <Action label={t("仅已启用", "Enabled only")} checked={filter() === "enabled"} onSelect={() => filter.set("enabled")} />
            <Separator />
            <Action label={t("刷新列表", "Refresh list")} onSelect={refreshAll} />
          </Menu>
          <NativeButton testID="plugins-manual-install" accessibilityLabel={t("手动安装插件", "Install plugin")}
            onPress={() => void openInstallModal()}
            style={{
              height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 0.5, borderColor: colors.line,
              backgroundColor: colors.surface, flexDirection: "row", alignItems: "center", gap: 6,
            }}
            hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}>
            <Icon name="plus" size={15} tint={colors.text} />
            <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>{t("安装", "Install")}</Text>
          </NativeButton>
        </View>
        <Dialog open={visible()} onOpenChange={({ open }) => { if (!open) closeInstall(); }}
          backdropStyle={backdrop()} style={dialogCard(560)}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={dialogTitle()}>{done() ? t("已安装", "Installed") : installing() ? t("插件安装中…", "Installing plugin…") : m.installError() ? t("插件安装失败", "Plugin installation failed") : reviewed() ? t("安装插件", "Install plugin") : t("添加插件", "Add plugin")}</Text>
            <Tool compact name="close" label={t("关闭", "Close")} onPress={closeInstall} />
          </View>
          <Scroll style={{ flexShrink: 1 }} contentStyle={{ gap: 12 }}>
          <If when={!reviewed()} else={
            <View style={{ gap: 8 }}>
              <Text style={dialogTitle()}>{reviewed()?.identity || installSpec()}</Text>
              <Text style={dialogText()}>{installSpec()}</Text>
              <If when={!!reviewed()?.host}><Text style={dialogText()}>{reviewed()?.host}</Text></If>
              <Text style={dialogText()}>{reviewed()?.registry || reviewed()?.kind || ""}</Text>
              <If when={!installing() && !done()}><Button variant="ghost" size="small" label={t("编辑", "Edit")} onPress={editInstall} /></If>
            </View>
          }>
            <If when={!recovering()}><Text style={dialogText()}>{t("输入插件包名或 GitHub 仓库地址，或选择本地目录。", "Enter a package name or GitHub repository, or choose a local folder.")}</Text></If>
            <If when={!localSpec()} else={<PathLabel path={installSpec()} zh={lang() === "zh-CN"} />}>
            <Input {...inputLook({ invalid: () => !!inspectError() })} autoFocus autoCorrect={false} autoCapitalize="none"
              testID="plugins-install-spec" accessibilityLabel={recovering() ? t("插件包名", "Plugin package name") : t("包名或地址", "Package name or address")}
              value={installSpec()} readonly={checking() || !!target()}
              placeholder={t("例如 dsh-plugin-whale-pet", "for example dsh-plugin-whale-pet")}
              onKeyDown={event => { if (!event.isComposing && event.key === "Enter") void runInstall(); }}
              onChange={({ value }) => { if (!checking() && !target()) { installSpec.set(value); editInstall(); } }} />
            </If>
            <If when={!recovering() && !target()}>
              <Actions>
                <Button variant="secondary" icon="folder-open" size="small" testID="plugins-install-folder"
                  label={t("选择本地目录", "Choose local folder")} disabled={checking()} onPress={() => void selectPluginDirectory()} />
                <If when={localSpec()}><Button variant="ghost" size="small" disabled={checking()} label={t("清除", "Clear")}
                  onPress={() => { localSpec.set(false); installSpec.set(""); editInstall(); }} /></If>
              </Actions>
            </If>
            <If when={!!inspectError()}><Note error text={inspectError()} /></If>
            <Menu align="end" margin={8} offset={4} {...menuPopup({ minWidth: 200 })} trigger={
              <NativeButton testID="plugins-registry" disabled={checking()} accessibilityLabel={t("安装源", "Registry")}
                style={{ alignSelf: "flex-end", flexDirection: "row", gap: 6, alignItems: "center", paddingVertical: 6 }}>
                <Text style={dialogText()}>{registryTitle(registry())}</Text><Icon name="chevron-down" size={14} tint={colors.muted} />
              </NativeButton>
            }>
              <Each of={[...choices(), "custom"]} key={url => url || "default"}>{url =>
                <Action label={registryTitle(url())} checked={registry() === url()} onSelect={() => { registry.set(url()); editInstall(); }} />
              }</Each>
            </Menu>
            <If when={registry() === "custom"}>
              <Input {...inputLook({ invalid: () => !!custom() && !source() })} autoCorrect={false} autoCapitalize="none"
                testID="plugins-custom-registry" accessibilityLabel={registryTitle("custom")} value={custom()} readonly={checking()}
                placeholder="https://npm.example.com/" onChange={({ value }) => { custom.set(value); editInstall(); }}
                onKeyDown={event => { if (!event.isComposing && event.key === "Enter") void runInstall(); }} />
              <If when={!!custom() && !source()}><Note error text={t("请输入以 http:// 或 https:// 开头的地址", "Enter an address starting with http:// or https://")} /></If>
            </If>
          </If>
          <If when={m.busy(installSpec().trim())}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Spinner size={14} tint={colors.muted} />
              <Text style={{ flex: 1, fontSize: 12, color: colors.muted, numberOfLines: 1 }}>
                {m.installLine() || t("正在准备安装…", "Preparing install…")}
              </Text>
            </View>
          </If>
          <If when={!m.busy(installSpec().trim()) && !!m.installError()}>
            <View style={{
              backgroundColor: colors.raised, borderRadius: 10, borderWidth: 1,
              borderColor: colors.border, padding: 10, gap: 6,
            }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={{ fontSize: 12, fontWeight: "600", color: isDark() ? "#f87171" : "#dc2626" }}>
                  {t("安装失败", "Install failed")}
                </Text>
                <Button size="small" variant="ghost" icon="copy"
                  label={copiedError() ? t("已复制", "Copied") : t("复制", "Copy")}
                  onPress={() => {
                    void Clipboard.writeText(m.installError()).then(() => copiedError.set(true), () => {});
                  }} />
              </View>
              <Scroll style={{ maxHeight: 140 }}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: isDark() ? "#f87171" : "#dc2626", userSelect: "text" }}>
                  {m.installError()}
                </Text>
              </Scroll>
            </View>
          </If>
          <If when={m.mirrorRecovery() && choices().includes(mirrorUrl)}>
            <Button variant="secondary" label={source() === mirrorUrl ? t("试试其他方式", "Try another way") : t("改用国内镜像", "Use the China mirror")}
              onPress={() => {
                if (source() !== mirrorUrl) registry.set(mirrorUrl);
                localSpec.set(false); installSpec.set(""); recovering.set(true); editInstall();
              }} />
          </If>
          <If when={!done() && !installing()}><View style={{ gap: 4, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: colors.raised, borderRadius: 8 }}>
            <Text style={dialogText()}>{t("请确认插件来源可信。插件在本机以你的权限运行，来源不明的插件可能损坏 DeepSeek Harness，或读取和泄露你的数据。", "Install only plugins you trust: they run with your permissions and can damage DeepSeek Harness or leak your data.")}</Text>
          </View></If>
          </Scroll>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <If when={!!reviewed()}><Button variant="secondary" label={installing() ? t("取消", "Cancel") : t("关闭", "Close")} onPress={closeInstall} /></If>
            <If when={!done() && !installing()}><Button testID="plugins-install-run" label={checking() ? t("正在检查…", "Checking…") : m.installError() || inspectError() ? t("重试", "Retry") : t("安装", "Install")}
              disabled={!installSpec().trim() || source() === undefined || checking()} onPress={() => void runInstall()} /></If>
          </View>
          <If when={visible()}><DialogNotice /></If>
        </Dialog>
        <FilePickerDialog picker={directoryPicker} />
          <If when={!!update()}>
            <PluginUpdateDialog
              store={s}
              update={update()!}
              close={() => update.set(null)}
              title={updateTitle()}
            />
          </If>
        <If when={m.errors()[scope()]}><Note error text={m.errors()[scope()]!} /></If>
        <If when={!m.errors()[scope()] && !groups().length}>
          <View style={{ paddingVertical: 32, alignItems: "center" }}>
            <Note text={t("未找到匹配的插件", "No matching plugins found")} />
          </View>
        </If>
        <Each of={groups()} key={g => g.id}>{group => {
          const isExpanded = () => !!query().trim() || !!expandedGroups()[group().id];
          const shownItems = () => isExpanded() ? group().items : group().items.slice(0, 6);
          const remaining = () => query().trim() ? 0 : Math.max(0, group().items.length - 6);
          const meta = () => groupMeta[group().id];
          return (
            <View style={{ gap: 8, paddingTop: 6 }}>
              <View style={{ gap: 2, paddingHorizontal: 10 }}>
                <Text style={{ fontSize: 16, fontWeight: "700", color: colors.text }}>{meta().title()}</Text>
                <Text style={{ fontSize: 13, color: colors.muted }}>{meta().desc()}</Text>
              </View>
                  <If
                    when={p.compact || listWidth() < 700}
                    else={
                <View style={{ gap: 4 }}>
                  <Each of={pairRows(shownItems())} key={pair => pair.map(x => x.name).join("|")}>{pair =>
                    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 20 }}>
                      <Each of={pair()} key={item => item.name}>{item => renderCard(item)}</Each>
                      <If when={pair().length === 1}><View style={{ flex: 1 }} /></If>
                    </View>
                  }</Each>
                </View>
              }>
                <View style={{ gap: 4 }}>
                  <Each of={shownItems()} key={item => item.name}>{item => renderCard(item)}</Each>
                </View>
              </If>
              <If when={remaining() > 0}>
                <NativeButton testID={`plugins-expand-${group().id}`} onPress={() => toggleGroup(group().id)}
                  style={{
                    alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6,
                    paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8,
                  }}
                  hoverStyle={{ backgroundColor: alpha(colors.text, 0.05) }}>
                  <Text style={{ fontSize: 13, color: colors.muted }}>
                    {isExpanded() ? t("收起", "Show less") : t(`展开其余 ${remaining()} 项`, `Show ${remaining()} more`)}
                  </Text>
                </NativeButton>
              </If>
            </View>
          );
        }}</Each>
      </View>
    </Scroll>
    </If>
  );
}

export function Mcp(p: PageProps) {
  const s = p.store, m = s.management, t = translator(s);
  m.observe(s, () => "mcp");
  const selected = signal<string | null>(null), close = () => selected.set(null);
  const imports = signal<McpSource[] | null>(null), picked = signal<string[]>([]), outcomes = signal<McpImportResult[]>([]);
  const scan = async () => { picked.set([]); outcomes.set([]); const next = await m.scanImports(); if (next) imports.set(next); };
  const submit = async () => {
    const items = (imports() ?? []).flatMap(source => source.servers ?? []).filter(item => picked().includes(item.id));
    const results = await m.importServers(items);
    if (results) { outcomes.set(results); picked.set([]); close(); }
  };
  const refresh = () => {
    if (selected() !== "") close();
    imports.set(null);
    void m.refresh("mcp", s.runtime().connected);
  };
  return <Scroll testID="app-mcp-page" keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={{ width: "100%", maxWidth: 900, alignSelf: "center", paddingHorizontal: p.compact ? 16 : 32, paddingTop: p.compact ? 18 : 36, paddingBottom: 70, gap: 20 }}>
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 18, lineHeight: 26, fontWeight: "500", color: colors.text }}>{t("连接器（MCP）", "Connectors (MCP)")}</Text>
        <Note text={t("管理本地和远程 MCP 服务", "Manage local and remote MCP servers")} />
      </View>
      <Actions>
        <Button testID="mcp-refresh" label={t("刷新", "Refresh")} variant="ghost" icon="reload" busy={!!m.loading().mcp} onPress={refresh} />
        <Button testID="mcp-add" label={t("添加", "Add")} variant="secondary" icon="plus" onPress={() => selected.set("")} />
      </Actions>
    </View>
    <If when={m.errors().mcp && !m.loading().mcp}><Note error text={m.errors().mcp!} /></If>
    <If when={selected() === ""}><Card title={t("新建服务", "New server")}><McpForm {...p} close={close} /></Card></If>
    <If when={m.revision() !== null && selected() !== ""}>
      <Section title={t("服务", "Servers")} note={String(m.servers().length)}>
        <If when={!m.servers().length}><Note text={t("还没有配置 MCP 服务。", "No MCP servers configured.")} /></If>
        <Each of={m.servers()} key={item => item.id}>{item =>
          <View style={{ gap: 10 }}>
            <Entry icon="link" title={item().name} detail={[item().raw?.transport, item().inherited && t("继承", "Inherited")].filter(Boolean).join(" · ")}
              trailing={<Badge label={item().state} />} expanded={selected() === item().id}
              onPress={() => selected.set(selected() === item().id ? null : item().id)} />
            <If when={selected() === item().id}>
              <If when={item().error}><Note error text={item().error!} /></If>
              <Preference label={t("启用", "Enabled")} value={item().state !== "off"}
                change={enabled => { void m.toggleServer(item().id, enabled, m.revision()!).then(ok => { if (ok) close(); }); }} />
              <If when={item().raw}><McpForm {...p} initial={item()} close={close} /></If>
              <If when={!item().inherited}><Remove store={s} remove={() => { void m.deleteServer(item().id, m.revision()!).then(ok => { if (ok) close(); }); }} /></If>
            </If>
          </View>
        }</Each>
      </Section>
      <Card>
        <Entry icon="download" title={m.busy("mcp:scan") ? t("正在扫描…", "Scanning…") : t("从其他应用导入", "Import from other apps")} onPress={() => void scan()} />
        <If when={imports() !== null}>
          <Each of={imports() ?? []}>{source => <View style={{ gap: 6 }}>
            <Note text={[source().kind, source().state, source().reason].filter(Boolean).join(" · ")} />
            <If when={source().path}><PathLabel path={source().path!} /></If>
            <Each of={source().servers ?? []} key={item => item.id}>{item => <View style={{ gap: 4 }}>
              <If when={!item().blocked && !outcomes().length} else={<Note text={[item().name, item().blocked?.kind, item().blocked?.detail].filter(Boolean).join(" · ")} />}>
                <Preference label={item().name} value={picked().includes(item().id)} change={on => picked.update(ids => on ? [...ids, item().id] : ids.filter(id => id !== item().id))} />
              </If>
              <Note text={[item().project, item().disabled && t("已禁用", "Disabled"), item().command].filter(Boolean).join(" · ")} />
              <Each of={outcomes().filter(result => result.id === item().id)}>{result => <Note error={result().status === "failed"} text={[result().status, result().message].filter(Boolean).join(" · ")} />}</Each>
            </View>}</Each>
          </View>}</Each>
          <Actions>
            <Button label={t("导入选中项", "Import selected")} busy={m.busy("mcp:import")} disabled={!picked().length || m.busy("mcp:import")} onPress={() => void submit()} />
            <Button variant="ghost" label={t("关闭", "Close")} onPress={() => imports.set(null)} />
          </Actions>
        </If>
      </Card>
    </If>
    <If when={!!m.status().length}><Section title={t("运行状态", "Runtime status")}>
      <Each of={m.status()} key={item => item.name}>{item => <View style={{ gap: 6 }}>
        <Note text={[item().name, item().status.state, item().status.reason, item().status.lastError].filter(Boolean).join(" · ")} />
        <If when={item().configured}><Actions><Button variant="secondary" busy={m.busy("mcp-restart:" + item().name)} label={t("重启", "Restart")} onPress={() => void m.restartServer(item().name)} /></Actions></If>
      </View>}</Each>
    </Section></If>
    </View>
  </Scroll>;
}

function McpForm(p: PageProps & { initial?: McpServer; close: () => void }) {
  const t = translator(p.store), m = p.store.management, initial = p.initial;
  const originalRevision = m.revision();
  const revision = () => initial ? originalRevision : m.revision();
  const draft = signal(mcpDraft(initial));
  const patch = (fields: Partial<McpDraft>) => draft.update(old => ({ ...old, ...fields }));
  const stdio = () => draft().transport === "stdio";
  const picker = createFilePicker(t);
  const selectCwd = async () => {
    const [cwd] = await picker.pick({
      ...storePickerSource(p.store, draft().cwd, stdio),
      mode: "directory", title: t("选择工作目录", "Choose working directory"),
    }).catch(() => {
      showAppNotice(t("无法选择目录，请检查访问权限。", "Cannot choose a folder. Check access permissions."), "", "error");
      return [];
    });
    if (cwd && stdio()) patch({ cwd });
  };
  const duplicate = () => m.servers().some(row => row.id !== initial?.id && row.name === draft().name.trim());
  const save = async () => {
    const version = revision();
    if (version === null || m.loading().mcp || duplicate()) return;
    if (await m.saveServer({ ...draft(), name: draft().name.trim() }, version, initial?.id)) p.close();
  };
  const fields = () => stdio() ? draft().env : draft().headers;
  const setFields = (rows: McpField[]) => patch(stdio() ? { env: rows } : { headers: rows });
  const setRow = (i: number, changes: Partial<McpField>) => setFields(fields().map((field, index) => i === index ? { ...field, ...changes } : field));
  return <View style={{ gap: 10 }}>
    <Field testID="mcp-name" label={t("名称", "Name")} value={draft().name} change={name => patch({ name })} />
    <If when={duplicate()}><Note error text={t("名称已存在，请选择其他名称。", "Choose a unique server name.")} /></If>
    <Segmented fill options={[{ value: "streamable-http", label: "Streamable HTTP" }, { value: "stdio", label: "stdio" }]}
      value={draft().transport} onChange={v => patch({ transport: v === "stdio" ? "stdio" : "streamable-http" })} />
    <If when={stdio()} else={<View style={{ gap: 8 }}>
      <Field testID="mcp-url" label="URL" value={draft().url} change={url => patch({ url })} />
      <Segmented fill options={[{ value: "none", label: t("无认证", "None") }, { value: "token", label: "Token" }, { value: "oauth", label: "OAuth" }]}
        value={draft().auth} onChange={v => patch({ auth: v === "token" || v === "oauth" ? v : "none" })} />
      <If when={draft().auth === "token"}><Field label="Token" secret hint={draft().tokenRef ? t("留空保留原值", "Leave blank to keep") : undefined} value={draft().token} change={token => patch({ token })} /></If>
      <If when={draft().auth === "oauth"}>
        <Field label="Client ID" value={draft().clientId} change={clientId => patch({ clientId })} />
        <Field label="Scope" value={draft().scope} change={scope => patch({ scope })} />
      </If>
    </View>}>
      <Field label={t("命令", "Command")} value={draft().command} change={command => patch({ command })} />
      <Field label={t("参数，每行一项", "Arguments, one per line")} multiline value={draft().args.join("\n")} change={v => patch({ args: v ? v.split(/\r?\n/) : [] })} />
      <Note text={t("工作目录", "Working directory")} />
      <If when={draft().cwd}><PathLabel path={draft().cwd} zh={p.store.settings().lang === "zh-CN"} /></If>
      <Actions>
        <Button testID="mcp-cwd-choose" variant="secondary" icon="folder-open" label={t("选择目录", "Choose folder")} onPress={() => void selectCwd()} />
        <If when={draft().cwd}><Button testID="mcp-cwd-clear" variant="ghost" label={t("清除", "Clear")} onPress={() => patch({ cwd: "" })} /></If>
      </Actions>
      <FilePickerDialog picker={picker} />
    </If>
    <Note text={stdio() ? t("环境变量", "Environment") : t("请求头", "Headers")} />
    <Each of={fields()} key="index">{(field, i) => <View style={{ gap: 6 }}>
      <Field hint={t("键", "Key")} value={field().key} change={key => setRow(i(), { key })} />
      <Field secret={field().secret} hint={field().ref ? t("留空保留原值", "Leave blank to keep") : t("值", "Value")} value={field().value} change={value => setRow(i(), { value })} />
      <Preference label={t("作为密钥存储", "Store as secret")} value={field().secret} change={secret => setRow(i(), { secret, ref: secret ? field().ref : undefined })} />
      <Button variant="ghost" label={t("移除此项", "Remove field")} onPress={() => setFields(fields().filter((_, index) => index !== i()))} />
    </View>}</Each>
    <Button variant="secondary" icon="plus" label={t("添加一项", "Add field")} onPress={() => setFields([...fields(), { key: "", value: "", secret: false }])} />
    <If when={revision() === null}><Note text={t("可以先填写，连接到 DSH 并刷新配置后即可保存。", "Fill in the form now. Connect to DSH and refresh settings to save.")} /></If>
    <Save store={p.store} valid={revision() !== null && !m.loading().mcp && !m.busy("mcp/save") && !duplicate() && !!draft().name.trim() && !!(stdio() ? draft().command : draft().url).trim()} save={() => void save()} cancel={p.close} />
  </View>;
}
