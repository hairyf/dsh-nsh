import { mirrorUrl, normalizeRegistry } from "../../shared/plugin-inspection";
import { PluginUpdateDialog } from "./plugin-update";
import { SkillsContent } from "./skills";
import { libraryTabs, LibrarySections, LibraryItemExtras } from "../../inject/library";
import { LibraryCard, libraryCardButton, libraryColumn, libraryExpansion, LibrarySection, LibraryIcon, LibraryScroll, LibrarySearch } from "./library-layout";
import type { PluginUpdate } from "../../shared/management";
import { DialogNotice, showAppNotice } from "../ui/notice-toast";
import { createFilePicker, FilePickerDialog, storePickerSource } from "../ui/file-picker";
import { groupOrder, listedPlugins, pluginGroup, pluginRank } from "../../registry/plugin-list";
import { missingInterface, webSettingsPages } from "./plugin-interfaces";
import { catalog, officialAdapters } from "../../registry/catalog";
import { isBundlePresent } from "../../shared/plugin-catalog";
import { PluginDetails } from "./plugin-components";
import { PathLabel } from "../../components/native/path-label";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  keymap,
  linkedSignal,
  platform,
  Scroll,
  signal,
  Text,
  View,
} from "nsh";
import { viewport as windowSize } from "../../components/native/zoom";
import { Dialog } from "../../components/native/dialog";
import { Button as NativeButton, Input, Menu, Switch, Tab, Tabs } from "nsh/base";
import {
  backdrop, Badge, Button, buttonLook, dialogCard, dialogText, dialogTitle,
  Icon, iconButtonGlyph, inputLook, insetSurface, menuPopup,
  segmentedLook, Spinner, switchLook, TAB_ICON_ROOM, TabTitle, toastText, toastTitle, underlineTabsLook,
} from "../../components/gallery-ui/index";
import type { Bundle } from "../../shared/contracts/management";
import { bundleSummary, bundleTitle } from "../../shared/management";
import { registeredAppPlugins, getActiveAppPlugins, isAppPackageVisible } from "../../inject/app";
import { Slot } from "../../inject/slots";
import { Action, Separator, Tool } from "../features/sessions/controls";
import { pageTop, Actions, Note, type PageProps, translator } from "./layout";

type PluginTab = "market" | "installed" | "unsupported";
type PluginFilter = "all" | "official" | "enabled";
const installDialogWidth = 560;
const installFieldLayout = () =>
  windowSize().width < installDialogWidth ? { width: "100%" as const } : { flex: 1, minWidth: 0 };

export function Plugins(
  p: PageProps & {
    initialTab?: string;
    configuration?: () => string;
    configure?: (name: string) => void;
    startChat?: (prompt: string) => void;
  },
) {
  const s = p.store,
    m = s.management,
    t = translator(s);
  const localSelection = signal("");
  const selection = p.configuration ?? localSelection;
  const configure = p.configure ?? localSelection.set;
  const library = linkedSignal((): string => {
    selection();
    return p.initialTab ?? "plugins";
  });
  const strip = underlineTabsLook();
  const extraTabs = computed(() => libraryTabs(s));
  const selectedTab = () => extraTabs().find((item) => item.page === library());
  const plugins = () => !skills() && !selectedTab();
  const skills = () => library() === "skills";
  const tab = signal<PluginTab>("market");
  const tabs = segmentedLook();
  const filter = signal<PluginFilter>("all");
  const query = signal("");
  const update = signal<PluginUpdate | null>(null);
  const listWidth = signal(960);
  const tabWidths = [signal(0), signal(0)] as const;
  const extraWidths = signal<Record<string, number>>({});
  // Gallery Underlined tabs measure bare labels so hiding icons can't change the fit check.
  const iconsFit = () =>
    [
      ...tabWidths.map((width) => width()),
      ...extraTabs().map((item) => extraWidths()[item.page] ?? 0),
    ].reduce((sum, width) => sum + width + TAB_ICON_ROOM + 18, 4) <= listWidth();
  const installOpen = signal(false);
  const installSpec = signal("");
  const directoryPicker = createFilePicker(t);
  const localSpec = signal(false);
  const copiedError = signal(false);
  const expansion = libraryExpansion();
  const unsupported = () => tab() === "unsupported";
  const listError = () =>
    m.errors().plugins || (tab() !== "installed" ? m.errors().market : undefined);
  let scrollY = 0;
  m.observe(s, () => (!skills() ? "plugins" : null));
  m.observe(s, () => (plugins() ? "market" : null));
  const lang = () => s.settings().lang;
  const iconFor = (name: string) =>
    registeredAppPlugins(s).find((a) => a.meta.packageName === name);
  function settingsFor(name: string) {
    if (missingInterface(name) || m.incompatiblePlugins()[name]) return;
    const config = getActiveAppPlugins(s, "app.configuration").find(
      (adapter) => adapter.meta.packageName === name,
    )?.configuration;
    return config?.visible?.(s) === false ? undefined : config;
  }
  const marketRows = computed(() => {
    const bundles = m.bundles();
    const rows = catalog.market(bundles, m.market());
    return [...listedPlugins(rows, m.plugins()), ...webSettingsPages(bundles)].filter((b) =>
      isAppPackageVisible(b.name),
    );
  });
  const selected = computed(() => marketRows().find((b) => b.name === selection()));
  const back = () => configure("");
  effect(() => {
    if (selection() && m.pluginDiscovery() === "ready" && !m.loading().market && !selected())
      back();
  });
  const searchFocused = signal(false);
  effect(() => {
    if (!plugins() || !searchFocused() || !query() || installOpen() || selected() || update())
      return;
    return keymap.bind("escape", () => query.set(""), { when: "always", overFocused: true });
  });
  const updateTitle = () => {
    const name = update()?.name ?? "";
    const row = marketRows().find((item) => item.name === name);
    return row ? bundleTitle(row, lang()) : name;
  };
  const groupTitles = {
    recommended: () => t("推荐插件", "Recommended plugins"),
    official: () => t("官方扩展", "Official extensions"),
    experimental: () => t("实验功能", "Experimental"),
    extra: () => t("社区与扩展", "Community & extra"),
  };
  const groups = computed(() => {
    const q = query().trim().toLowerCase();
    const mode = unsupported() ? "all" : filter();
    const rows = marketRows().filter((b) => {
      if (unsupported() !== !!missingInterface(b.name)) return false;
      if (tab() === "installed" && !isBundlePresent(b)) return false;
      if (mode === "official" && !b.official && !officialAdapters.has(b.name)) return false;
      if (mode === "enabled" && !b.enabled) return false;
      return !q || catalog.matches(b, q, bundleTitle(b, lang()), bundleSummary(b, lang()));
    });
    return groupOrder
      .map((id) => {
        const items = rows.filter((b) => pluginGroup(b) === id);
        items.sort((a, b) => pluginRank(a) - pluginRank(b));
        return { id, items };
      })
      .filter((group) => group.items.length > 0);
  });
  const refreshAll = () => {
    void m.refresh("plugins", s.runtime().connected);
    void m.refresh("market", s.runtime().connected);
  };
  const inspectError = signal(""), recovering = signal(false), done = signal(false);
  const checking = signal(false), registry = signal(""), custom = signal(""), choices = signal<string[]>([]);
  const installIdentity = signal("");
  const target = signal<{ name: string; version: string } | undefined>(undefined);
  const activeScope = signal<{ current: () => boolean } | null>(null);
  cleanup(() => installOpen.set(false));
  const visible = () => installOpen() && !!activeScope()?.current();
  const installing = () => m.busy(installSpec().trim());
  const source = () => registry() === "custom" ? normalizeRegistry(custom().trim()) : registry();
  const canInstall = () =>
    !!installSpec().trim() &&
    !!choices().length &&
    source() !== undefined &&
    !checking() &&
    !installing() &&
    !installIdentity();
  const installTitle = () => {
    if (done()) return t("已安装", "Installed");
    if (installIdentity()) return t("插件安装中…", "Installing plugin…");
    if (m.installError()) return t("插件安装失败", "Plugin installation failed");
    return target() ? t("安装插件", "Install plugin") : t("添加插件", "Add plugin");
  };
  const registryTitle = (url: string) => url === "custom" ? t("自定义地址", "Custom address") :
    url === "https://registry.npmmirror.com/" ? t("中国大陆镜像源", "Mainland China mirror") :
    url === "https://registry.npmjs.org/" ? t("npm 官方源", "Official npm registry") : url || t("默认安装源", "Default registry");
  const editInstall = () => {
    installIdentity.set("");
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
    if (!visible() || !canInstall() || selectedSource === undefined) return;
    // Local specs accepted by plugins/inspect must originate in the directory picker.
    if (!localSpec() && /^(?:file:|link:|[a-z]:[\\/]|[\\/]|\.{1,2}(?:[\\/]|$)|~[\\/])/i.test(spec)) {
      inspectError.set(t("请使用目录选择器选择插件目录。", "Use the folder picker to choose a plugin folder."));
      return;
    }
    const isCurrent = () => visible() && scope === activeScope();
    checking.set(true);
    editInstall();
    try {
      const result = await m.inspectPlugin(spec, selectedSource, target());
      if (!isCurrent()) return;
      if (!result) throw new Error(t("无法核对安装包或版本，未安装。", "Cannot verify package or version. Nothing was installed."));
      installIdentity.set(result.identity || spec);
      checking.set(false);
      const ok = await m.installPlugin(result, spec);
      if (!isCurrent()) return;
      if (ok) done.set(true);
      else {
        installIdentity.set("");
        if (m.installError())
          showAppNotice(
            t("插件安装失败，请查看详细信息。", "Plugin installation failed. See details."),
            "",
            "error",
          );
      }
    } catch (error) {
      if (isCurrent()) {
        installIdentity.set("");
        inspectError.set(error instanceof Error ? error.message : String(error));
      }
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
  let selectedPage: string | undefined;
  effect(() => {
    const current = selectedTab()?.page;
    if (selectedPage && selectedPage !== current) {
      const previous = selectedPage;
      const scope = s.deviceScope();
      queueMicrotask(() => {
        if (s.deviceScope() !== scope || selectedTab()?.page === previous) return;
        closeInstall();
        if (library() === previous && m.pluginDiscovery() !== "pending") library.set("plugins");
      });
    }
    selectedPage = current;
  });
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
      done.set(false);
      recovering.set(false);
      // A catalog review pins the resolved package@version, including scoped names.
      const pinned = pending.review.spec;
      const separator = pinned.lastIndexOf("@");
      target.set(
        pending.review.fromCatalog
          ? { name: pinned.slice(0, separator), version: pinned.slice(separator + 1) }
          : undefined,
      );
      localSpec.set(pending.review.kind === "path");
      installSpec.set(pending.key);
      registry.set(pending.review.registry ?? "");
      choices.set(registry() ? [registry(), ""] : [""]);
      installIdentity.set(pending.review.identity || pending.key);
      checking.set(false);
      installOpen.set(true);
      const ok = await pending.result;
      if (activeScope() === resumed && visible()) {
        done.set(ok);
        if (!ok) installIdentity.set("");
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
    target.set(
      item?.installTarget ? { name: item.name, version: item.installTarget.version } : undefined,
    );
    editInstall();
    registry.set("");
    if (remember !== "custom") custom.set("");
    choices.set([]);
    installOpen.set(true);
    checking.set(false);
    const offered = await m.registries().catch(() => [""]);
    if (!visible() || scope !== activeScope()) return;
    choices.set(offered);
    registry.set(
      remember !== undefined && (remember === "custom" || offered.includes(remember))
        ? remember
        : (offered[0] ?? ""),
    );
  };
  const canToggle = (b: Bundle) =>
    isBundlePresent(b) &&
    !b.readOnlyReason &&
    !m.incompatiblePlugins()[b.name] &&
    !b.error &&
    b.availability !== "missing";
  const toggle = (b: Bundle, enabled: boolean) =>
    void m.pluginChange("plugins/toggleBundle", { name: b.name, enabled }, b.name);
  const isBusy = (b: Bundle) =>
    m.busy(b.name) || (!!b.installTarget?.spec && m.busy(b.installTarget.spec));
  const renderCard = (item: () => Bundle) => {
    const activeItem = () => m.bundles().find((b) => b.name === item().name) ?? item();
    const isInstalled = () => isBundlePresent(activeItem());
    const channel = () =>
      isInstalled()
        ? activeItem()
            .version?.match(/^v?\d+\.\d+\.\d+-(alpha|beta)(?:[.+]|$)/i)?.[1]
            ?.toLowerCase()
        : undefined;
    const iconSize =
      catalog.meta(item().name)?.cardIconSize ?? iconFor(item().name)?.meta.cardIconSize ?? 19;
    const incompatible = () => !!m.incompatiblePlugins()[item().name];
    const writable = () => isInstalled() && !activeItem().readOnlyReason;
    const canRemove = () =>
      writable() && activeItem().removable && !catalog.embedded(activeItem().name);
    const builtin = () => m.builtins.control(item().name);
    const grant = () => m.localExtensions.grant(item().name);
    const canInstallClient = () => isInstalled() && !!activeItem().dshNsh && !incompatible();
    const offer = () => m.pluginUpdates()[item().name];
    const reason = () => t("与当前 DSH 版本不兼容", "Incompatible with this DSH version");
    const config = computed(() => settingsFor(item().name));
    const row = libraryCardButton();
    const icon = () => ({ size: iconSize, tint: iconButtonGlyph({ on: true }).tint });
    const hasChip = () => !!config()?.configured;
    const configured = computed(() => config()?.configured?.(s));
    const openDetails = () => configure(item().name);
    const chipLabel = () =>
      configured() === undefined
        ? t("设置", "Settings")
        : configured()
          ? t("已配置", "Configured")
          : t("未配置", "Not configured");
    return (
      <LibraryCard id={"plugin-card-" + item().name} disableHover={incompatible()}>
        <NativeButton
          {...row}
          hoverStyle={{}}
          disabledStyle={undefined}
          style={{
            ...row.style,
            ...(incompatible() ? row.disabledStyle : {}),
          }}
          testID={`plugin-item-${item().name}`}
          accessibilityLabel={
            hasChip()
              ? `${bundleTitle(item(), lang())} · ${chipLabel()}`
              : bundleTitle(item(), lang())
          }
          onPress={openDetails}
        >
          <LibraryIcon>
            {iconFor(item().name)?.renderIcon?.(icon()) ?? (
              <Icon
                name={
                  iconFor(item().name)?.meta.icon ??
                  catalog.meta(item().name)?.icon ??
                  missingInterface(item().name)?.icon ??
                  "puzzle"
                }
                {...icon()}
              />
            )}
          </LibraryIcon>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
              <Text style={{ ...toastTitle(), numberOfLines: 1, flexShrink: 1 }}>
                {bundleTitle(item(), lang())}
              </Text>
              <If
                when={
                  grant()?.[1].certified &&
                  grant()?.[0] === activeItem().dshNsh?.id &&
                  grant()?.[1].root === activeItem().dshNsh?.root
                }
              >
                <Badge label={t("✓ DSH NSH 认证开发者", "✓ DSH NSH verified developer")} />
              </If>
              <Slot
                name="plugins.item.preview"
                store={s}
                entryKey={activeItem().name}
                owner={{ bundle: activeItem() }}
              />
              <Slot name="plugins.detail.badge" store={s} owner={{ bundle: activeItem() }} />
              <If when={channel()}>
                {(label) => <Badge label={label() === "beta" ? "preview" : label()} />}
              </If>
            </View>
            <If
              when={
                incompatible()
                  ? reason()
                  : bundleSummary(item(), lang()) ||
                    item().version ||
                    item().installTarget?.version ||
                    (item().name !== bundleTitle(item(), lang()) ? item().name : "")
              }
            >
              {(summary) => <Text style={{ ...toastText(), numberOfLines: 1 }}>{summary()}</Text>}
            </If>
          </View>
          <If when={unsupported()}>
            <Icon name="chevron" {...iconButtonGlyph()} />
          </If>
        </NativeButton>
        <If when={hasChip()}>
          <NativeButton
            testID={`plugin-settings-${item().name}`}
            accessibilityLabel={chipLabel()}
            onPress={openDetails}
            style={{ flexShrink: 0 }}
          >
            <Badge
              tone={configured() === undefined ? "neutral" : configured() ? "accent" : "warn"}
              label={chipLabel()}
            />
          </NativeButton>
        </If>
        <If when={!unsupported()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginLeft: "auto" }}>
            <If when={!!offer()}>
              <NativeButton
                testID={`plugin-update-${item().name}`}
                accessibilityLabel={bundleTitle(item(), lang()) + " · " + t("更新", "Update")}
                style={{ justifyContent: "center", minHeight: 36, cursor: "pointer" }}
                onPress={() => update.set(offer())}
              >
                <Badge tone="accent" label={t("更新", "Update")} />
              </NativeButton>
            </If>
            <If when={canToggle(activeItem())}>
              <Switch
                testID={"plugin-enabled-" + item().name}
                accessibilityLabel={t("启用 ", "Enable ") + bundleTitle(item(), lang())}
                {...switchLook(() => activeItem().enabled)}
                checked={activeItem().enabled}
                disabled={isBusy(item())}
                onChange={({ checked }) => toggle(activeItem(), checked)}
              />
            </If>
            <If
              when={isBusy(item()) && !canToggle(activeItem())}
              else={
                <>
                  <If when={!isInstalled() && !!item().installTarget?.spec}>
                    <Tool
                      testID={`plugin-install-${item().name}`}
                      name="plus"
                      label={t("安装", "Install")}
                      onPress={() => void openInstallModal(item())}
                    />
                  </If>
                  <Slot
                    name="plugins.item.control"
                    store={s}
                    entryKey={activeItem().name}
                    owner={{ bundle: activeItem() }}
                  />
                  <Slot name="plugins.detail.actions" store={s} owner={{ bundle: activeItem() }} />
                  <If when={canRemove() || canInstallClient() || !!grant() || !!builtin()}>
                    <View style={incompatible() ? row.disabledStyle : undefined}>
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
                            disabled={isBusy(item())}
                          />
                        }
                      >
                        <If when={builtin()}>
                          {(control) => (
                            <Action
                              label={
                                control().enabled()
                                  ? t("停用本机适配", "Disable local adapter")
                                  : t("启用本机适配", "Enable local adapter")
                              }
                              onSelect={() => void control().toggle()}
                            />
                          )}
                        </If>
                        <If when={canInstallClient()}>
                          <Action
                            label={
                              grant()
                                ? t("更新本机扩展", "Update local extension")
                                : t("安装本机扩展", "Install local extension")
                            }
                            onSelect={() => void m.localExtensions.install(activeItem())}
                          />
                        </If>
                        <If when={!!grant()}>
                          <Action
                            danger
                            label={t(
                              "卸载本机扩展并撤销信任",
                              "Uninstall locally and revoke trust",
                            )}
                            onSelect={() => void m.localExtensions.revoke(item().name)}
                          />
                        </If>
                        <If when={canRemove()}>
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
                    </View>
                  </If>
                </>
              }
            >
              <View
                style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}
              >
                <Spinner {...iconButtonGlyph()} />
              </View>
            </If>
          </View>
        </If>
      </LibraryCard>
    );
  };
  const Library = () => (
    <If
      when={!selected()}
      else={
        <Each of={selected() ? [selected()!] : []} key={(item) => item.name}>
          {(item) => (
            <PluginDetails
              store={s}
              bundle={item()}
              compact={p.compact}
              back={back}
              busy={isBusy(item())}
              update={m.pluginUpdates()[item().name]}
              onUpdate={update.set}
              toggle={canToggle(item()) ? toggle : undefined}
              settings={settingsFor(item().name)}
              install={() => void openInstallModal(item())}
            />
          )}
        </Each>
      }
    >
      <View
        class="bg-background"
        style={{ flex: 1, minHeight: 0, paddingTop: pageTop(p.compact ? 10 : 20) }}
      >
        <View style={{ paddingHorizontal: p.compact ? 16 : 32 }}>
          <View testID="library-tabs" style={libraryColumn}>
            <View style={strip.rule} />
            <Scroll horizontal scrollbar={false} style={{ flexGrow: 0 }}>
              <Tabs
                accessibilityLabel={t("扩展库", "Library")}
                style={strip.style}
                indicatorStyle={strip.indicatorStyle}
              >
                <Tab
                  testID="library-tab-plugins"
                  {...strip.tab({ selected: plugins })}
                  selected={plugins()}
                  onPress={() => library.set("plugins")}
                >
                  <TabTitle
                    underline
                    icon={iconsFit() ? "puzzle" : undefined}
                    onWidth={tabWidths[0].set}
                    name={t("插件", "Plugins")}
                    selected={plugins()}
                  />
                </Tab>
                <Tab
                  testID="library-tab-skills"
                  {...strip.tab({ selected: skills })}
                  selected={skills()}
                  onPress={() => {
                    searchFocused.set(false);
                    library.set("skills");
                  }}
                >
                  <TabTitle
                    underline
                    icon={iconsFit() ? "spark" : undefined}
                    onWidth={tabWidths[1].set}
                    name={t("技能", "Skills")}
                    selected={skills()}
                  />
                </Tab>
                <Each of={extraTabs()} key={(item) => item.page}>
                  {(item) => {
                    const selected = () => library() === item().page;
                    return (
                      <Tab
                        testID={"library-tab-" + item().page}
                        {...strip.tab({ selected })}
                        selected={selected()}
                        onPress={() => {
                          searchFocused.set(false);
                          library.set(item().page);
                        }}
                      >
                        <TabTitle
                          underline
                          icon={iconsFit() ? item().meta.icon : undefined}
                          onWidth={(width) =>
                            extraWidths.update((widths) =>
                              widths[item().page] === width
                                ? widths
                                : { ...widths, [item().page]: width },
                            )
                          }
                          name={t(item().meta.title.zh, item().meta.title.en)}
                          selected={selected()}
                        />
                      </Tab>
                    );
                  }}
                </Each>
              </Tabs>
            </Scroll>
          </View>
        </View>
        <If
          when={plugins()}
          else={
            <If
              when={skills()}
              else={
                <LibraryScroll
                  id={"library-" + library() + "-page"}
                  compact={p.compact}
                  resize={listWidth.set}
                >
                  <Slot
                    name="plugins.library.page"
                    entryKey={library()}
                    store={s}
                    owner={{
                      sessionId: null,
                      library: {
                        Sections: LibrarySections,
                        ItemExtras: LibraryItemExtras,
                        single: () => p.compact || listWidth() < 700,
                        narrow: () => listWidth() < 520,
                        install: openInstallModal,
                      },
                    }}
                  />
                </LibraryScroll>
              }
            >
              <LibraryScroll id="library-skills-page" compact={p.compact} resize={listWidth.set}>
                <SkillsContent
                  store={s}
                  single={p.compact || listWidth() < 700}
                  narrow={listWidth() < 520}
                  startChat={p.startChat}
                />
              </LibraryScroll>
            </If>
          }
        >
          <LibraryScroll
            id="plugins-page"
            compact={p.compact}
            resize={listWidth.set}
            initialY={scrollY}
            onScroll={(y) => {
              scrollY = y;
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <View style={{ width: platform.desktop ? undefined : 300, maxWidth: "100%" }}>
                <Tabs
                  class={tabs.class}
                  style={tabs.style}
                  indicatorClass={tabs.indicatorClass}
                  indicatorStyle={tabs.indicatorStyle}
                >
                  <Each
                    of={[
                      { id: "market" as PluginTab, label: t("插件市场", "Market") },
                      { id: "installed" as PluginTab, label: t("已安装", "Installed") },
                      { id: "unsupported" as PluginTab, label: t("暂未适配", "Unsupported") },
                    ]}
                    key={(x) => x.id}
                  >
                    {(x) => {
                      const active = () => tab() === x().id;
                      return (
                        <Tab
                          testID={`plugins-tab-${x().id}`}
                          selected={active()}
                          {...tabs.segment({ selected: active })}
                          onPress={() => tab.set(x().id)}
                        >
                          <Text {...tabs.label(active)}>{x().label}</Text>
                        </Tab>
                      );
                    }}
                  </Each>
                </Tabs>
              </View>
            </View>
            <LibrarySearch
              id="plugins-search"
              value={query()}
              hint={t("搜索插件名称", "Search plugin names")}
              clear={t("清除插件搜索", "Clear plugin search")}
              focus={searchFocused.set}
              change={query.set}
            >
              <If when={unsupported()}>
                <Tool name="reload" label={t("刷新列表", "Refresh list")} onPress={refreshAll} />
              </If>
              <If when={!unsupported()}>
                <Menu
                  align="end"
                  margin={8}
                  offset={4}
                  {...menuPopup({ minWidth: 160 })}
                  trigger={
                    <Tool
                      name="sliders"
                      testID="plugins-filter"
                      label={t("筛选与刷新", "Filter and refresh")}
                      selected={filter() !== "all"}
                    />
                  }
                >
                  <Action
                    label={t("全部", "All")}
                    checked={filter() === "all"}
                    onSelect={() => filter.set("all")}
                  />
                  <Action
                    label={t("仅官方", "Official only")}
                    checked={filter() === "official"}
                    onSelect={() => filter.set("official")}
                  />
                  <Action
                    label={t("仅已启用", "Enabled only")}
                    checked={filter() === "enabled"}
                    onSelect={() => filter.set("enabled")}
                  />
                  <Separator />
                  <Action label={t("刷新列表", "Refresh list")} onSelect={refreshAll} />
                  <Each of={m.builtins.local} key={(item) => item.id}>
                    {(item) => (
                      <Action
                        label={t("本机扩展 · ", "Local extension · ") + item().id}
                        checked={item().enabled()}
                        onSelect={() => void item().toggle()}
                      />
                    )}
                  </Each>
                  <Each
                    of={Object.values(m.localExtensions.grants()).filter(
                      (g) => !g.revoked && !m.bundles().some((b) => b.name === g.package),
                    )}
                    key={(g) => g.package}
                  >
                    {(g) => (
                      <Action
                        danger
                        label={t("撤销本机信任 · ", "Revoke trust · ") + g().package}
                        onSelect={() => void m.localExtensions.revoke(g().package)}
                      />
                    )}
                  </Each>
                </Menu>
                <Slot name="plugins.tab" store={s} owner={{ query: query() }} />
                <Slot name="plugins.add.actions" store={s} />
                <Button
                  testID="plugins-manual-install"
                  accessibilityLabel={t("手动安装插件", "Install plugin")}
                  icon="plus"
                  variant="secondary"
                  label={t("安装", "Install")}
                  onPress={() => void openInstallModal()}
                />
              </If>
            </LibrarySearch>
            <If when={listError()}>{(message) => <Note error text={message()} />}</If>
            <If when={!listError() && !groups().length}>
              <View style={{ paddingVertical: 32, alignItems: "center" }}>
                <Note text={t("未找到匹配的插件", "No matching plugins found")} />
              </View>
            </If>
            <If when={!unsupported()}>
              <Slot name="plugins.item" store={s} owner={{ query: query() }} />
            </If>
            <Each of={groups()} key={(g) => g.id}>
              {(group) => (
                <LibrarySection
                  id={"plugins-expand-" + group().id}
                  title={groupTitles[group().id]()}
                  t={t}
                  expansion={expansion}
                  showAll={!!query().trim()}
                  items={group().items}
                  single={p.compact || listWidth() < 700}
                  itemKey={(item) => item.name}
                  render={renderCard}
                />
              )}
            </Each>
          </LibraryScroll>
        </If>
      </View>
    </If>
  );
  function InstallDialog() {
    return (
      <>
        <Dialog
          open={visible()}
          animation="fade"
          onOpenChange={({ open }) => {
            if (!open) closeInstall();
          }}
          backdropStyle={backdrop()}
          style={dialogCard(installDialogWidth)}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={dialogTitle()}>{installTitle()}</Text>
            <Tool compact name="close" label={t("关闭", "Close")} onPress={closeInstall} />
          </View>
          <Scroll style={{ flexShrink: 1 }} contentStyle={{ gap: 12 }}>
            <If
              when={!installIdentity()}
              else={<Text style={toastTitle()}>{installIdentity()}</Text>}
            >
              <If when={!recovering() && !target()}>
                <Text style={dialogText()}>
                  {t(
                    "输入插件包名或 GitHub 仓库地址，或选择本地目录。",
                    "Enter a package name or GitHub repository, or choose a local folder.",
                  )}
                </Text>
              </If>
              <View class="flex-row flex-wrap items-center justify-end gap-2">
                <If
                  when={!localSpec()}
                  else={
                    <View style={installFieldLayout()}>
                      <PathLabel path={installSpec()} zh={lang() === "zh-CN"} />
                    </View>
                  }
                >
                  <Input
                    {...inputLook({
                      invalid: () => !!inspectError(),
                      style: installFieldLayout,
                    })}
                    autoFocus={!target()}
                    autoCorrect={false}
                    autoCapitalize="none"
                    testID="plugins-install-spec"
                    accessibilityLabel={
                      recovering()
                        ? t("插件包名", "Plugin package name")
                        : t("包名或地址", "Package name or address")
                    }
                    value={installSpec()}
                    readonly={checking() || !!target()}
                    placeholder={t("例如 dsh-plugin-whale-pet", "for example dsh-plugin-whale-pet")}
                    onKeyDown={(event) => {
                      if (!event.isComposing && event.key === "Enter") void runInstall();
                    }}
                    onChange={({ value }) => {
                      if (!checking() && !target()) {
                        installSpec.set(value);
                        editInstall();
                      }
                    }}
                  />
                </If>
                <Menu
                  align="end"
                  margin={8}
                  offset={4}
                  {...menuPopup({ minWidth: 200 })}
                  trigger={
                    <NativeButton
                      testID="plugins-registry"
                      disabled={checking() || !choices().length}
                      accessibilityLabel={t("安装源", "Registry")}
                      {...buttonLook("secondary", { style: { maxWidth: 240, flexShrink: 1 } })}
                    >
                      <Text style={{ ...dialogText(), flexShrink: 1, numberOfLines: 1 }}>
                        {registryTitle(registry())}
                      </Text>
                      <Icon name="chevron-down" {...iconButtonGlyph()} />
                    </NativeButton>
                  }
                >
                  <Each of={[...choices(), "custom"]} key={(url) => url || "default"}>
                    {(url) => (
                      <Action
                        label={registryTitle(url())}
                        checked={registry() === url()}
                        onSelect={() => {
                          registry.set(url());
                          editInstall();
                        }}
                      />
                    )}
                  </Each>
                </Menu>
              </View>
              <If when={!recovering() && !target()}>
                <Actions>
                  <Button
                    variant="secondary"
                    icon="folder-open"
                    size="small"
                    testID="plugins-install-folder"
                    label={t("选择本地目录", "Choose local folder")}
                    disabled={checking()}
                    onPress={() => void selectPluginDirectory()}
                  />
                  <If when={localSpec()}>
                    <Button
                      variant="ghost"
                      size="small"
                      disabled={checking()}
                      label={t("清除", "Clear")}
                      onPress={() => {
                        localSpec.set(false);
                        installSpec.set("");
                        editInstall();
                      }}
                    />
                  </If>
                </Actions>
              </If>
              <If when={!!inspectError()}>
                <Note error text={inspectError()} />
              </If>
              <If when={registry() === "custom"}>
                <Input
                  {...inputLook({ invalid: () => !!custom() && !source() })}
                  autoCorrect={false}
                  autoCapitalize="none"
                  testID="plugins-custom-registry"
                  accessibilityLabel={registryTitle("custom")}
                  value={custom()}
                  readonly={checking()}
                  placeholder="https://npm.example.com/"
                  onChange={({ value }) => {
                    custom.set(value);
                    editInstall();
                  }}
                  onKeyDown={(event) => {
                    if (!event.isComposing && event.key === "Enter") void runInstall();
                  }}
                />
                <If when={!!custom() && !source()}>
                  <Note
                    error
                    text={t(
                      "请输入以 http:// 或 https:// 开头的地址",
                      "Enter an address starting with http:// or https://",
                    )}
                  />
                </If>
              </If>
            </If>
            <If when={installing()}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Spinner {...iconButtonGlyph()} />
                <Text style={{ ...toastText(), flex: 1, numberOfLines: 1 }}>
                  {m.installLine() && m.installLine() !== installIdentity()
                    ? m.installLine()
                    : t("正在准备安装…", "Preparing install…")}
                </Text>
              </View>
            </If>
            <If when={!installing() && !!m.installError()}>
              <View style={{ ...insetSurface(), padding: 10, gap: 6 }}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Note error text={t("安装失败", "Install failed")} />
                  <Button
                    size="small"
                    variant="ghost"
                    icon="copy"
                    label={copiedError() ? t("已复制", "Copied") : t("复制", "Copy")}
                    onPress={() => {
                      void Clipboard.writeText(m.installError()).then(
                        () => copiedError.set(true),
                        () => {},
                      );
                    }}
                  />
                </View>
                <Scroll style={{ maxHeight: 140 }}>
                  <Text style={{ ...dialogText(), userSelect: "text" }}>{m.installError()}</Text>
                </Scroll>
              </View>
            </If>
            <If when={m.mirrorRecovery() && choices().includes(mirrorUrl)}>
              <Button
                variant="secondary"
                label={
                  source() === mirrorUrl
                    ? t("试试其他方式", "Try another way")
                    : t("改用国内镜像", "Use the China mirror")
                }
                onPress={() => {
                  if (source() !== mirrorUrl) registry.set(mirrorUrl);
                  localSpec.set(false);
                  installSpec.set("");
                  recovering.set(true);
                  editInstall();
                }}
              />
            </If>
            <If when={!installIdentity()}>
              <View
                style={{ ...insetSurface(), gap: 4, paddingVertical: 10, paddingHorizontal: 12 }}
              >
                <Text style={dialogText()}>
                  {t(
                    "请确认插件来源可信。插件在本机以你的权限运行，来源不明的插件可能损坏 DeepSeek Harness，或读取和泄露你的数据。",
                    "Install only plugins you trust: they run with your permissions and can damage DeepSeek Harness or leak your data.",
                  )}
                </Text>
              </View>
            </If>
          </Scroll>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button
              variant="secondary"
              label={done() ? t("关闭", "Close") : t("取消", "Cancel")}
              onPress={closeInstall}
            />
            <If when={!installIdentity()}>
              <Button
                testID="plugins-install-run"
                label={
                  checking()
                    ? t("正在检查…", "Checking…")
                    : m.installError() || inspectError()
                      ? t("重试", "Retry")
                      : t("安装", "Install")
                }
                disabled={!canInstall()}
                onPress={() => void runInstall()}
              />
            </If>
          </View>
          <If when={visible()}>
            <DialogNotice />
          </If>
        </Dialog>
        <FilePickerDialog picker={directoryPicker} />
      </>
    );
  }
  return (
    <View class="bg-background" style={{ flex: 1 }}>
      <Library />
      <InstallDialog />
      <If when={!!update()}>
        <PluginUpdateDialog
          store={s}
          update={update()!}
          close={() => update.set(null)}
          title={updateTitle()}
        />
      </If>
    </View>
  );
}
