import { computed, effect, linkedSignal, platform, Storage, Text, View } from "nsh";
import { Button, Menu } from "nsh/base";
import { buttonLabel, buttonLook, colors, Icon, menuPopup, Tip } from "../../components/gallery-ui";
import { SidebarItem } from "../features/sessions/sidebar-item";
import type { DshStore } from "../../shared/app-store";
import { isAdapterActive } from "../../inject/activation";
import { pluginActivationIssue } from "../../inject/diagnostics";
import type { AppPluginAdapter } from "../../inject/app-types";
import type { PluginMeta } from "../../inject/types";
import { getActiveAppPlugins, registeredAppPlugins } from "../../inject/app";
import { Action, Tool } from "../features/sessions/controls";

// Existing installations saved the default local profile under this key.
function preferenceKey(scope: string) {
  return scope === '["local",null,"nsh"]' ? "app.mode" : "app.mode:" + scope;
}

export function createModes(
  store: DshStore,
  builtins: readonly AppPluginAdapter[],
  dismiss: () => void,
) {
  // The connection observer may have read the inventory while the engine was still starting.
  store.management.observe(store, () => (store.engineReady() ? "plugins" : null), true);
  const preferred = linkedSignal((): string | null => {
    store.deviceScope();
    return null;
  });
  let writes = Promise.resolve();
  effect(() => {
    const key = preferenceKey(store.deviceScope());
    let current = true;
    void writes.then(() => Storage.getItem(key)).catch(() => null).then(id => {
      if (current && preferred() === null) preferred.set(id || "classic");
    });
    return () => { current = false; };
  });
  function remember(id: string) {
    const key = preferenceKey(store.deviceScope());
    preferred.set(id);
    writes = writes.then(() => Storage.setItem(key, id)).catch(() => {});
  }
  const registered = computed(() => {
    const modes = registeredAppPlugins(store).filter(
      (plugin) => plugin.mode && plugin.mountPoints.includes("app.mode"),
    );
    return [...new Set([...builtins, ...modes])];
  });
  const requested = computed(() => registered().find((plugin) => plugin.meta.id === preferred()));
  function pending(plugin: AppPluginAdapter) {
    return (
      store.engineReady() && isAdapterActive(store, plugin.meta) && !confirmed().includes(plugin)
    );
  }
  const restoring = computed(() => {
    const plugin = requested();
    if (!plugin) return platform.desktop && preferred() === null;
    if (store.management.pluginDiscovery() === "pending")
      return store.starting() || store.engineReady();
    return store.management.pluginDiscovery() === "ready" && !active() && pending(plugin);
  });
  // A saved choice alone cannot establish that this host still has the plugin.
  const preview = computed(() => {
    const plugin = restoring() ? requested() : undefined;
    if (!plugin) return undefined;
    const bundle = store.management.bundles().find(row => row.name === plugin.meta.packageName);
    if (!bundle?.enabled || bundle.incompatible || bundle.error || bundle.availability === "missing") return undefined;
    return plugin;
  });
  // A transient disconnect suspends live capabilities, not an already mounted mode.
  const confirmed = computed(() =>
    store.management.pluginDiscovery() === "ready"
      ? getActiveAppPlugins(store).filter((plugin) => registered().includes(plugin))
      : [],
  );
  const available = computed(() => (store.engineReady() ? confirmed() : []));
  const listed = computed(() =>
    store.engineReady()
      ? registered().filter((plugin) => {
          if (available().includes(plugin)) return true;
          const bundle = store.management
            .bundles()
            .find((row) => row.name === plugin.meta.packageName);
          if (
            !bundle?.enabled ||
            bundle.incompatible ||
            bundle.error?.code === "incompatible-version"
          )
            return false;
          const host = bundle.rows?.find((row) => row.rowId === plugin.meta.hostRowId);
          return !store.management
            .plugins()
            .some((entry) => entry.entryId === host?.entryId && !entry.enabled);
        })
      : [],
  );
  const active = computed<AppPluginAdapter | undefined>((previous) => {
    const candidate = requested();
    if (!candidate || store.management.pluginDiscovery() !== "ready") return;
    if (confirmed().includes(candidate)) return candidate;
    if (previous === candidate && isAdapterActive(store, candidate.meta)) return candidate;
  });
  effect(() => {
    const plugin = requested();
    if (!plugin || active() || !store.engineReady() || store.management.pluginDiscovery() !== "ready" ||
        store.management.loading().plugins || store.management.errors().plugins) return;
    const bundle = store.management.bundles().find(row => row.name === plugin.meta.packageName);
    const host = bundle?.rows?.find(row => row.rowId === plugin.meta.hostRowId);
    const entry = store.management.plugins().find(row => row.entryId === host?.entryId);
    if (isAdapterActive(store, plugin.meta)) return;
    if (bundle?.enabled && !bundle.incompatible && !bundle.error && bundle.availability !== "missing" &&
        entry?.enabled && (entry.fiberPhase === "pending" || entry.fiberPhase === "loading")) return;
    // Recheck after device resets and inventory publication finish in this turn.
    let current = true;
    queueMicrotask(() => { if (current) remember("classic"); });
    return () => { current = false; };
  });
  function select(id: string) {
    if (id !== "classic" && !available().some(plugin => plugin.meta.id === id)) return;
    dismiss();
    remember(id);
  }
  function cycle() {
    const ids = ["classic", ...available().map(plugin => plugin.meta.id)];
    if (ids.length > 1) select(ids[(ids.indexOf(active()?.meta.id ?? "classic") + 1) % ids.length]);
  }
  function ready(id: string) {
    if (
      store.management.pluginDiscovery() !== "ready" ||
      store.management.loading().plugins ||
      store.management.errors().plugins
    )
      return;
    const plugin = registered().find((candidate) => candidate.meta.id === id);
    if (plugin && pending(plugin)) return;
    return !!plugin && available().includes(plugin);
  }
  return {
    available,
    listed,
    active,
    restoring,
    preview,
    select,
    cycle,
    registered,
    ready,
    issue: (meta: PluginMeta, zh: boolean, steps = false) =>
      pluginActivationIssue(store, meta, zh, steps),
    refreshing: () => !!store.management.loading().plugins,
    failed: () => store.engineReady() && !!store.management.errors().plugins,
    retry: () => { if (store.engineReady()) void store.management.refresh("plugins"); },
  };
}

export type Modes = Omit<ReturnType<typeof createModes>, "registered" | "ready">;

export function primaryMode(modes: Modes) {
  return modes.active() ?? modes.available()[0] ?? modes.listed()[0];
}

export function ModeMenu(p: { modes: Modes; zh: boolean; rail?: boolean; titleBar?: boolean }) {
  const classic = () => (p.zh ? "经典模式" : "Classic");
  const nameOf = (meta: PluginMeta) => (p.zh ? meta.title.zh : meta.title.en);
  const target = () => (p.modes.restoring() || p.modes.active() ? undefined : primaryMode(p.modes));
  const displayed = () => (p.titleBar ? (p.modes.active() ?? p.modes.preview()) : target());
  const currentName = () => {
    const mode = displayed();
    return mode ? nameOf(mode.meta) : classic();
  };
  const iconID = () => `mode-icon-${displayed()?.meta.id ?? "classic"}`;
  const switchLabel = () => {
    if (p.modes.restoring() || p.modes.active()) return p.zh ? "回到经典模式" : "Back to Classic";
    const plugin = target();
    return plugin
      ? (p.zh ? "前往 " : "Go to ") + nameOf(plugin.meta)
      : p.zh
        ? "界面模式"
        : "Interface modes";
  };
  const ready = () => p.modes.available().length > 0;
  const more = () => p.titleBar || p.modes.listed().length > 1 || p.modes.failed();
  const select = () => p.modes.select(target()?.meta.id ?? "classic");
  const chip = {
    disabled: p.modes.restoring,
    style: { paddingHorizontal: 6, flexShrink: 1, minWidth: 0 },
  };
  const Switch = () =>
    p.titleBar ? (
      <Button
        testID="mode-switch"
        accessibilityLabel={switchLabel()}
        disabled={p.modes.restoring()}
        tooltip={<Tip label={switchLabel()} placement="bottom" />}
        onPress={ready() ? select : undefined}
        {...buttonLook("ghost", chip)}
      >
        <View testID={iconID()} style={{ flexShrink: 0 }}>
          {displayed()?.renderIcon?.({ size: 16, tint: colors.text }) ?? (
            <Icon name={displayed()?.meta.icon ?? "chat"} size={16} tint={colors.text} />
          )}
        </View>
        <Text style={{ ...buttonLabel("ghost", chip), flexShrink: 1, numberOfLines: 1 }}>
          {currentName()}
        </Text>
      </Button>
    ) : (
      <SidebarItem
        disabled={p.modes.restoring()}
        testID="mode-switch"
        label={switchLabel()}
        rail={!!p.rail}
        icon={target()?.meta.icon ?? "chat"}
        renderIcon={target()?.renderIcon}
        iconID={iconID()}
        chevronID="mode-chevron"
        press={ready() ? select : undefined}
      />
    );
  if (p.modes.restoring())
    return (
      <View style={{ flexDirection: p.rail ? "column" : "row", alignItems: "center" }}>
        <Switch />
      </View>
    );
  return (
    <If when={p.modes.listed().length > 0 || p.modes.failed()}>
      <View style={{ flexDirection: p.rail ? "column" : "row", alignItems: "center" }}>
        <If when={ready()}>
          <Switch />
        </If>
        {/* The primary action never opens a chooser when a mode is available. */}
        <If when={!ready() || more()}>
          <Menu
            margin={8}
            offset={4}
            {...menuPopup()}
            trigger={
              <If when={ready()} else={<Switch />}>
                <Tool
                  testID="mode-more"
                  name={p.titleBar ? "chevron-down" : "ellipsis"}
                  label={p.zh ? "更多模式" : "More modes"}
                />
              </If>
            }
          >
            <Action
              testID="mode-classic"
              label={classic()}
              checked={!p.modes.active()}
              onSelect={() => p.modes.select("classic")}
            />
            <Each of={p.modes.listed()} key={(plugin) => plugin.meta.id}>
              {(plugin) => {
                const available = () => p.modes.available().includes(plugin());
                const name = () => nameOf(plugin().meta);
                return (
                  <>
                    <Action
                      testID={`mode-${plugin().meta.id}`}
                      disabled={!available()}
                      label={
                        available() ? name() : name() + " · " + p.modes.issue(plugin().meta, p.zh)
                      }
                      checked={p.modes.active() === plugin()}
                      onSelect={() => p.modes.select(plugin().meta.id)}
                    />
                    <If when={!available()}>
                      <Action
                        testID={`mode-help-${plugin().meta.id}`}
                        disabled
                        label={p.modes.issue(plugin().meta, p.zh, true)}
                        onSelect={() => {}}
                      />
                    </If>
                  </>
                );
              }}
            </Each>
            <If when={p.modes.failed() || p.modes.listed().length > p.modes.available().length}>
              <If when={p.modes.failed()}>
                <Action
                  label={p.zh ? "无法读取模式状态" : "Could not read mode status"}
                  disabled
                  onSelect={() => {}}
                />
              </If>
              <Action
                testID="mode-retry"
                disabled={p.modes.refreshing()}
                label={
                  p.modes.refreshing()
                    ? p.zh
                      ? "正在检查…"
                      : "Checking…"
                    : p.zh
                      ? "重新检查"
                      : "Check again"
                }
                onSelect={p.modes.retry}
              />
            </If>
          </Menu>
        </If>
      </View>
    </If>
  );
}
