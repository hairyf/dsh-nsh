import { View } from "nsh";
import { TerminalPane } from "../../components/terminal";
import { findSidebarPlugin } from "../../inject/app";
import type { PluginSettingsPageProps } from "../../inject/app-types";
import type { AppPage } from "../types/navigation";
import type { MobileConnection } from "../utils/mobile-connection";
import { AboutPage } from "./about";
import { ArchivedChatsPage } from "./archived-chats";
import { Schedules } from "./automation";
import { Devices } from "./devices";
import { AppearancePage, DisplaySettingsPage, PersonalSettingsPage } from "./directory";
import { ShortcutsPage } from "./shortcuts";
import { EnvironmentPage } from "./environment";
import { DiagnosticsPage } from "./diagnostics";
import { Plugins } from "./extensions";
import type { PageProps } from "./layout";
import { Providers } from "./providers";
import { UsagePage } from "./usage";
import { Files, Git } from "./workspace";
import type { PluginSettingsGroups, SettingsSection } from "../features/sessions/settings-sidebar";
import type { SchedulesController } from "../features/sessions/schedules-state";

export function SettingsHost(
  p: PageProps & {
    section: () => SettingsSection;
    plugins: () => PluginSettingsGroups;
    select: (id: SettingsSection) => void;
    openSettings?: PluginSettingsPageProps["openSettings"];
    providerOrigin?: () => string | undefined;
    returnFromProvider?: () => void;
    bindProviderBack?: (handler: () => void) => () => void;
    back: () => void;
  },
) {
  const active = () =>
    p
      .plugins()
      .flatMap((group) =>
        group.rows.filter((row) => row.id === p.section()).map((row) => ({ group, row })),
      );
  return (
    <View style={{ flex: 1 }}>
      <If when={p.section() === "environment"}>
        <EnvironmentPage {...p} />
      </If>
      <If when={p.section() === "diagnostics"}>
        <DiagnosticsPage {...p} />
      </If>
      <If when={p.section().startsWith("about")}>
        <AboutPage {...p} />
      </If>
      <If when={p.section() === "providers"}>
        <Providers {...p} />
      </If>
      <Each of={p.section().startsWith("provider:") ? [p.section().slice(9)] : []} key={(id) => id}>
        {(id) => (
          <Providers
            {...p}
            initialProvider={id()}
            originTitle={p.providerOrigin?.()}
            leaveDetail={p.returnFromProvider ?? (() => p.select("providers"))}
          />
        )}
      </Each>
      <If when={p.section() === "usage"}>
        <UsagePage {...p} />
      </If>
      <If when={p.section() === "archive"}>
        <ArchivedChatsPage {...p} />
      </If>
      <If when={p.section() === "personal"}>
        <PersonalSettingsPage {...p} />
      </If>
      <If when={p.section() === "display"}>
        <DisplaySettingsPage {...p} />
      </If>
      <If when={p.section() === "appearance"}>
        <AppearancePage {...p} />
      </If>
      <If when={p.section() === "shortcuts"}>
        <ShortcutsPage {...p} />
      </If>
      <Each of={active()} key={(item) => JSON.stringify([p.store.deviceScope(), item.row.id])}>
        {(item) => {
          const Section = item().row.render;
          const select = (id: string) => {
            const target = item().group.rows.find((row) => row.localId === id);
            if (target) p.select(target.id);
          };
          return (
            <Section
              store={p.store}
              compact={p.compact}
              select={select}
              back={p.back}
              openSettings={p.openSettings}
              navigate={p.navigate}
            />
          );
        }}
      </Each>
    </View>
  );
}

export function PageHost(
  p: PageProps & {
    page: () => AppPage;
    configuration?: () => string;
    configure?: (name: string) => void;
    back: () => void;
    mobileConnection?: MobileConnection;
    schedulesState?: SchedulesController;
    openSession?: (id: string) => void;
    startChat?: (prompt?: string) => void;
  },
) {
  return (
    <View style={{ flex: 1 }}>
      <If when={p.page() === "devices"}>
        <Devices {...p} mobileConnection={p.mobileConnection} />
      </If>
      <If when={p.page() === "plugins"}>
        <Plugins
          {...p}
          configuration={p.configuration}
          configure={p.configure}
          startChat={p.startChat}
        />
      </If>
      <If when={p.page() === "terminal"}>
        <TerminalPane store={p.store} compact={p.compact} back={p.back} />
      </If>
      <If when={p.page() === "files"}>
        <Files {...p} />
      </If>
      <If when={p.page() === "git"}>
        <Git {...p} />
      </If>
      <If when={p.page() === "schedules"}>
        <Schedules
          {...p}
          state={p.schedulesState}
          openSession={p.openSession}
          startChat={p.startChat}
        />
      </If>
      <If when={p.page() === "mcp"}>
        <Plugins {...p} initialTab="connectors" />
      </If>
      <If when={p.page() === "providers"}>
        <Providers {...p} />
      </If>
      <If when={p.page().startsWith("plugin:")}>
        <Each
          of={(() => {
            const plugin = findSidebarPlugin(p.store, p.page());
            return plugin?.sidebarPage ? [plugin] : [];
          })()}
          key={(plugin) => plugin.meta.id}
        >
          {(plugin) => {
            const Page = plugin().sidebarPage!.render;
            const configure = () => {
              p.navigate("plugins");
              p.configure?.(plugin().meta.packageName);
            };
            return (
              <Page
                store={p.store}
                compact={p.compact}
                navigate={p.navigate}
                openSession={p.openSession}
                openConfiguration={
                  p.configure &&
                  plugin().configuration &&
                  plugin().configuration?.visible?.(p.store) !== false
                    ? configure
                    : undefined
                }
              />
            );
          }}
        </Each>
      </If>
    </View>
  );
}
