import { computed, effect, platform, signal, View } from "nsh";
import { BackHandler } from "nsh/mobile";
import {
  SettingsSidebar,
  pluginSettingsGroups,
  type SettingsSection,
} from "../../../../../client/app/features/sessions/settings-sidebar";
import { SettingsHost } from "../../../../../client/app/pages";
import { Directory } from "../../../../../client/app/pages/directory";
import { Button } from "../../../../../client/components/gallery-ui";
import type { ModeProps } from "../../../../../client/inject/app-types";
import { modeInventory } from "../../shared/mode-inventory";
import { startBuiltins } from "../../../../../client/inject/builtins";
import { metadata } from "../../meta";
import * as plugin from "../../apply";
import { DsBotRoot } from "../../app";
import { WorkspaceFrame } from "../../../../../client/app/shell/workspace-frame";
import { chrome } from "../../../../../client/app/config/layout";

export function fixtureSidebar(): ModeProps["desktopSidebar"] {
  const folded = signal(false);
  const width = signal<number>(chrome.sidebar.initial);
  return { folded, setFolded: folded.set, width, resize: width.set };
}

// Isolated business fixtures omit host navigation but exercise the real frame.
export function fixtureFrame(p: Pick<ModeProps, "compact" | "store">): ModeProps["Frame"] {
  return (slots) => {
    const Conversation = slots.Content;
    const Content = () => (
      <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
        <Conversation />
      </View>
    );
    return (
      <WorkspaceFrame
        zh={p.store.settings().lang.startsWith("zh")}
        compact={!platform.desktop || p.compact}
        ids={slots.ids}
        layout={slots.layout}
        TitleActions={slots.TitleActions}
        sharedTitle={platform.desktop && slots.sharedTitle}
        Sidebar={slots.SidebarBody}
        Content={Content}
        Overlays={slots.Overlays}
      />
    );
  };
}

// Direct mode fixtures mock shell navigation only. Registration, directory, sidebar and pages are real.
export function FixtureRoot(p: Omit<ModeProps, "desktopSidebar" | "Frame">) {
  const Frame = fixtureFrame(p);
  const desktopSidebar = fixtureSidebar();
  const open = signal(false);
  const selected = signal<SettingsSection | null>(null);
  const inventory = modeInventory(true);
  const store = {
    ...p.store,
    deviceScope: () => p.scope,
    runtime: p.store.runtime ?? (() => ({ dshPid: 1 })),
    engineReady: () => true,
    choiceName: (_field: string, value: string) => value ?? "",
    management: { plugins: () => inventory.plugins, bundles: () => inventory.bundles },
  } as unknown as ModeProps["store"];
  startBuiltins(store, [{ metadata, ...plugin }]);
  const plugins = computed(() => pluginSettingsGroups(store));
  const section = (): SettingsSection => selected() ?? "display";
  const select = (id: SettingsSection) => selected.set(id);
  const back = () => {
    if (!p.compact || !selected()) open.set(false);
    selected.set(null);
  };
  effect(() => {
    if (platform.os === "android" && open())
      return BackHandler.on("press", () => {
        back();
        return true;
      });
  });
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: open() ? "none" : "flex" }}>
        <DsBotRoot {...p} Frame={Frame} desktopSidebar={desktopSidebar}
          openSettings={(id) => {
            open.set(true);
            if (id && !id.startsWith("configuration:")) select(id as SettingsSection);
          }}
          settingsOpen={open}
        />
      </View>
      <If when={open()}>
        <View style={{ flex: 1, flexDirection: p.compact ? "column" : "row" }}>
          <If
            when={p.compact}
            else={
              <View style={{ width: 260 }}>
                <SettingsSidebar
                  store={store}
                  plugins={plugins}
                  collapsed={false}
                  section={section}
                  onSelect={select}
                  onBack={back}
                />
              </View>
            }
          >
            <Button
              testID="compact-page-back"
              variant="ghost"
              label="Back"
              icon="back"
              onPress={back}
            />
          </If>
          <If
            when={p.compact && !selected()}
            else={
              <SettingsHost
                compact={p.compact}
                store={store}
                navigate={back}
                section={section}
                openSettings={(id) => select(id as SettingsSection)}
                plugins={plugins}
                select={select}
                back={back}
              />
            }
          >
            <Directory
              compact={p.compact}
              store={store}
              navigate={back}
              features={false}
              plugins={plugins}
              select={select}
            />
          </If>
        </View>
      </If>
    </View>
  );
}
