import { View } from "nsh";
import { TerminalPane } from "../../components/terminal";
import { findSidebarPlugin } from "../../../plugins/adapt/app";
import type { AppPage } from "../types/navigation";
import type { MobileConnection } from "../utils/mobile-connection";
import { Agents } from "./agents";
import { Schedules } from "./automation";
import { Devices } from "./devices";
import { DisplaySettingsPage, PersonalSettingsPage, SystemSettingsPage } from "./directory";
import { Mcp, Plugins } from "./extensions";
import type { PageProps } from "./layout";
import { Providers } from "./providers";
import { Files, Git } from "./workspace";
import type { SettingsSection } from "../features/sessions/settings-sidebar";
import type { SchedulesController } from "../features/sessions/schedules-state";

export function SettingsHost(p: PageProps & { section: () => SettingsSection }) {
  return <View style={{ flex: 1 }}>
    <If when={p.section() === "system"}><SystemSettingsPage {...p} /></If>
    <If when={p.section() === "providers"}><Providers {...p} /></If>
    <If when={p.section() === "personal"}><PersonalSettingsPage {...p} /></If>
    <If when={p.section() === "mcp"}><Mcp {...p} /></If>
    <If when={p.section() === "display"}><DisplaySettingsPage {...p} /></If>
  </View>;
}

export function PageHost(p: PageProps & {
  page: () => AppPage;
  back: () => void;
  mobileConnection?: MobileConnection;
  schedulesState?: SchedulesController;
  openSession?: (id: string) => void;
  startChat?: (prompt?: string) => void;
}) {
  return <View style={{ flex: 1 }}>
    <If when={p.page() === "devices"}><Devices {...p} mobileConnection={p.mobileConnection} /></If>
    <If when={p.page() === "agents"}><Agents {...p} /></If>
    <If when={p.page() === "plugins"}><Plugins {...p} /></If>
    <If when={p.page() === "terminal"}><TerminalPane store={p.store} compact={p.compact} back={p.back} /></If>
    <If when={p.page() === "files"}><Files {...p} /></If>
    <If when={p.page() === "git"}><Git {...p} /></If>
    <If when={p.page() === "schedules"}><Schedules {...p} state={p.schedulesState} openSession={p.openSession} startChat={p.startChat} /></If>
    <If when={p.page() === "mcp"}><Mcp {...p} /></If>
    <If when={p.page() === "providers"}><Providers {...p} /></If>
    <If when={p.page().startsWith("plugin:")}>
      <Each of={(() => { const plugin = findSidebarPlugin(p.page()); return plugin?.sidebarPage ? [plugin] : []; })()} key={plugin => plugin.meta.id}>
        {plugin => {
          const Page = plugin().sidebarPage!.render;
          return <Page store={p.store} compact={p.compact} navigate={p.navigate} openSession={p.openSession} />;
        }}
      </Each>
    </If>
  </View>;
}
