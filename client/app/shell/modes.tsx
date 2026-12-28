import { computed, signal, Storage, View } from "nsh";
import { Menu } from "nsh/base";
import { menuPopup } from "../../components/gallery-ui";
import { SidebarItem } from "../features/sessions/sidebar-item";
import type { DshStore } from "../../shared/app-store";
import { pluginActivationIssue, type PluginMeta } from "../../../plugins/adapt/types";
import { appPlugins, getActiveAppPlugins } from "../../../plugins/adapt/app";
import { Action, Tool } from "../features/sessions/controls";

const preference = "app.mode";

export function createModes(store: DshStore, dismiss: () => void) {
  // The connection observer may have read the inventory while the engine was still starting.
  store.management.observe(store, () => store.engineReady() ? "plugins" : null);
  const preferred = signal<string | null>(null);
  void Storage.getItem(preference).catch(() => null).then(id => {
    if (preferred() === null) preferred.set(id || "classic");
  });
  const registered = appPlugins.filter(plugin => plugin.mode && plugin.mountPoints.includes("app.mode"));
  const requested = computed(() => registered.find(plugin => plugin.meta.id === preferred()));
  // Disconnected and idle must still expose the host's reconnect controls.
  const restoring = computed(() => preferred() === null || (!!requested() && (store.starting() || store.engineReady()) &&
    store.management.pluginDiscovery() === "pending"));
  // Early inventory can rule out a static sidebar, never authorize the live mode.
  const preview = computed(() => {
    const plugin = restoring() ? requested() : undefined;
    if (!plugin) return undefined;
    const bundle = store.management.bundles().find(row => row.name === plugin.meta.packageName);
    if (bundle && (!bundle.enabled || bundle.error || bundle.availability === "missing")) return undefined;
    return plugin;
  });
  // A transient disconnect suspends live capabilities, not an already mounted mode.
  const confirmed = computed(() => store.management.pluginDiscovery() === "ready"
    ? getActiveAppPlugins(store).filter(plugin => registered.includes(plugin)) : []);
  const available = computed(() => store.engineReady() ? confirmed() : []);
  const listed = computed(() => store.engineReady() ? registered.filter(plugin => {
    if (available().includes(plugin)) return true;
    const bundle = store.management.bundles().find(row => row.name === plugin.meta.packageName);
    if (!bundle?.enabled) return false;
    const host = bundle.rows?.find(row => row.rowId === plugin.meta.hostRowId);
    return !store.management.plugins().some(entry => entry.entryId === host?.entryId && !entry.enabled);
  }) : []);
  const active = computed(() => confirmed().find(plugin => plugin.meta.id === preferred()));
  function select(id: string) {
    if (id !== "classic" && !available().some(plugin => plugin.meta.id === id)) return;
    dismiss();
    preferred.set(id);
    void Storage.setItem(preference, id).catch(() => {});
  }
  function cycle() {
    const ids = ["classic", ...available().map(plugin => plugin.meta.id)];
    if (ids.length > 1) select(ids[(ids.indexOf(active()?.meta.id ?? "classic") + 1) % ids.length]);
  }
  return { available, listed, active, restoring, preview, select, cycle,
    issue: (meta: PluginMeta, zh: boolean, steps = false) => pluginActivationIssue(store, meta, zh, steps),
    refreshing: () => !!store.management.loading().plugins,
    failed: () => store.engineReady() && !!store.management.errors().plugins,
    retry: () => { if (store.engineReady()) void store.management.refresh("plugins"); },
  };
}

export type Modes = Omit<ReturnType<typeof createModes>, "preview">;

export function ModeMenu(p: { modes: Modes; zh: boolean; rail?: boolean }) {
  const classic = () => p.zh ? "经典模式" : "Classic";
  const nameOf = (meta: PluginMeta) => p.zh ? meta.title.zh : meta.title.en;
  const target = () => p.modes.restoring() || p.modes.active() ? undefined : p.modes.available()[0] ?? p.modes.listed()[0];
  const switchLabel = () => {
    if (p.modes.restoring() || p.modes.active()) return p.zh ? "回到经典模式" : "Back to Classic";
    const plugin = target();
    return plugin ? (p.zh ? "前往 " : "Go to ") + nameOf(plugin.meta) : (p.zh ? "界面模式" : "Interface modes");
  };
  const ready = () => p.modes.available().length > 0;
  const more = () => p.modes.listed().length > 1 || p.modes.failed();
  const Switch = () => <SidebarItem disabled={p.modes.restoring()} testID="mode-switch" label={switchLabel()} rail={!!p.rail}
    icon={target()?.meta.icon ?? "chat"} renderIcon={target()?.renderIcon}
    iconID={`mode-icon-${target()?.meta.id ?? "classic"}`} chevronID="mode-chevron"
    press={ready() ? () => p.modes.select(target()?.meta.id ?? "classic") : undefined} />;
  if (p.modes.restoring()) return <View style={{ flexDirection: p.rail ? "column" : "row", alignItems: "center" }}><Switch /></View>;
  return <If when={p.modes.listed().length > 0 || p.modes.failed()}>
    <View style={{ flexDirection: p.rail ? "column" : "row", alignItems: "center" }}>
      <If when={ready()}><Switch /></If>
      {/* The primary action never opens a chooser when a mode is available. */}
      <If when={!ready() || more()}>
        <Menu margin={8} offset={4} {...menuPopup()} trigger={
          <If when={ready()} else={<Switch />}>
            <Tool testID="mode-more" name="ellipsis" label={p.zh ? "更多模式" : "More modes"} />
          </If>
        }>
          <Action testID="mode-classic" label={classic()} checked={!p.modes.active()} onSelect={() => p.modes.select("classic")} />
          <Each of={p.modes.listed()} key={plugin => plugin.meta.id}>{plugin => {
            const available = () => p.modes.available().includes(plugin());
            const name = () => nameOf(plugin().meta);
            return <>
              <Action testID={`mode-${plugin().meta.id}`} disabled={!available()}
                label={available() ? name() : name() + " · " + p.modes.issue(plugin().meta, p.zh)}
                checked={p.modes.active() === plugin()} onSelect={() => p.modes.select(plugin().meta.id)} />
              <If when={!available()}>
                <Action testID={`mode-help-${plugin().meta.id}`} disabled
                  label={p.modes.issue(plugin().meta, p.zh, true)} onSelect={() => {}} />
              </If>
            </>;
          }}</Each>
          <If when={p.modes.failed() || p.modes.listed().length > p.modes.available().length}>
            <If when={p.modes.failed()}>
              <Action label={p.zh ? "无法读取模式状态" : "Could not read mode status"} disabled onSelect={() => {}} />
            </If>
            <Action testID="mode-retry" disabled={p.modes.refreshing()}
              label={p.modes.refreshing() ? (p.zh ? "正在检查…" : "Checking…") : (p.zh ? "重新检查" : "Check again")}
              onSelect={p.modes.retry} />
          </If>
        </Menu>
      </If>
    </View>
  </If>;
}
