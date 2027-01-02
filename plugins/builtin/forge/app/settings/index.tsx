import { computed, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { translator } from "../../../../../client/app/pages/layout";
import { pluginComponents } from "../../../../../client/shared/plugin-catalog";
import { ComponentIdentity, PluginComponents } from "../../../../../client/app/pages/plugin-components";
import { Button, Caption, dialogTitle, Icon, iconButtonGlyph, IconTile } from "../../../../../client/components/gallery-ui";
import type { AppPluginAdapter } from "@dsh-nsh/extensions";
import { isForgeRowActive, reviewPanelActive } from "../../shared/components";
import { forgeMeta } from "../../meta";
import { WorktreeSettings } from "../worktree/settings";
import { HostForm } from "./host-form";
import type { Forge } from "./hosts";

type Props = Parameters<NonNullable<AppPluginAdapter["configuration"]>["render"]>[0];
type Page = Forge | "worktree";

const pages = new Map<string, Page>([["worktree", "worktree"], ["forge-github", "github"], ["forge-gitlab", "gitlab"]]);
const icon = (row: string) => row.includes("worktree") ? "folder" : "merge";

export function ForgeSettings(props: Props) {
  const { store } = props;
  const owner = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  return (
    <Each of={store.engineReady() && store.management.bundles().some(b => b.name === forgeMeta.packageName && b.enabled) ? [owner()] : []} key={value => value}>
      {() => <SettingsPage {...props} />}
    </Each>
  );
}

function SettingsPage(props: Props) {
  const { store } = props;
  const t = translator(store);
  const title = () => t(forgeMeta.title.zh, forgeMeta.title.en);
  const selected = signal<string | null>(null);
  const bundle = computed(() => store.management.bundles().find(b => b.name === forgeMeta.packageName));
  function page(row: string) {
    const id = pages.get(row);
    if (!id || !isForgeRowActive(store, row)) return;
    const visible = id === "worktree" ? isForgeRowActive(store, "worktree-ui") : reviewPanelActive(store);
    return visible ? id : undefined;
  }
  const configure = (row: string) => {
    const id = page(row);
    if (id) return { testID: "forge-settings-" + id, open: () => selected.set(row) };
  };
  const current = computed(() => {
    const item = bundle(), key = selected();
    if (!item || !key) return;
    const id = page(key);
    const row = pluginComponents(item, store.management.plugins(), store.settings().lang).find(row => row.rowId === key);
    if (id && row) return { ...row, id };
  });
  const back = () => selected() ? selected.set(null) : props.back();
  effect(() => {
    const row = selected();
    if (!row || current()) return;
    queueMicrotask(() => {
      if (selected() === row && !current()) selected.set(null);
    });
  });
  effect(() => {
    if (props.inline && !current()) return;
    return keymap.bind("escape", back, { when: "always", overFocused: true });
  });
  const Content = () => (
    <>
      <If when={!props.inline || !!current()}>
        <View style={{ alignSelf: "flex-start", marginTop: props.inline ? 24 : 0 }}>
          <Button
            testID="forge-settings-back"
            icon="back"
            variant="ghost"
            size="small"
            label={current() ? title() : t("返回插件", "Back to plugins")}
            onPress={back}
          />
        </View>
      </If>
      <If when={!current()}>
        <If when={!props.inline}>
          <Text style={{ ...dialogTitle(), marginTop: 20 }}>{title()}</Text>
        </If>
        <If when={bundle()}>
          {(item) => (
            <PluginComponents
              store={store}
              bundle={item()}
              compact={props.compact}
              icon={icon}
              configure={configure}
            />
          )}
        </If>
      </If>
      <Each of={current() ? [current()!] : []} key={(row) => row.id}>
        {(row) => (
          <View style={{ marginTop: 32 }}>
            <If when={!props.compact}>
              <IconTile name={icon(row().rowId)} />
            </If>
            <View style={{ marginTop: props.compact ? 0 : 20, marginBottom: 32, gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <If when={props.compact}>
                  <Icon
                    name={icon(row().rowId)}
                    size={18}
                    tint={iconButtonGlyph({ on: true }).tint}
                  />
                </If>
                <Text style={{ ...dialogTitle(), flexShrink: 1 }}>{row().title}</Text>
              </View>
              <ComponentIdentity row={row()} />
              <If when={!!row().description}>
                <Caption label={row().description!} />
              </If>
            </View>
            <If
              when={row().id === "worktree"}
              else={<HostForm store={store} forge={row().id as Forge} />}
            >
              <WorktreeSettings store={store} />
            </If>
          </View>
        )}
      </Each>
    </>
  );
  if (props.inline) return <Content />;
  return (
    <Scroll testID="app-forge-page" keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
      <View
        style={{
          width: "100%",
          maxWidth: 900,
          alignSelf: "center",
          paddingHorizontal: props.compact ? 16 : 32,
          paddingTop: props.compact ? 18 : 36,
          paddingBottom: 70,
        }}
      >
        <Content />
      </View>
    </Scroll>
  );
}
