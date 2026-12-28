import { signal } from "nsh";
import { SupermeshIcon } from "./icon";
import { QueryClient, QueryClientProvider } from "nsh-query";
import type { AppPluginAdapter, SidebarPluginPageProps } from "../../../../client/inject/app-types";
import { supermeshMeta } from "../meta";
import { bindSupermeshStore } from "./apis";
import { bindPluginContext, PluginContext } from "./config/context";
import { createTranslator } from "./hooks/use-translation";
import { Panel } from "./panel";
import { createAppStore } from "./store";
import type { ClientContext } from "./types/context";

const supermeshQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

export function SupermeshPanel(props: SidebarPluginPageProps) {
  bindSupermeshStore(props.store);
  const appStore = createAppStore();
  const isZh = () => props.store.settings().lang === "zh-CN";
  const t = createTranslator(isZh);

  const openSession = (sessionId: string) => {
    props.store.selectSession(sessionId);
    props.openSession?.(sessionId);
    props.navigate("chats");
  };

  const contentWidth = signal(0);
  const ctx: ClientContext = {
    contentWidth,
    store: props.store,
    compact: () => props.compact,
    layout: {
      beginNavigation: () => ({ aborted: false }),
    },
    uiWorkspace: {
      openSession,
    },
    navigate: (page: string) => props.navigate(page as any),
  };

  const value = { ctx, t, useStore: appStore.useStore, actions: appStore.actions };
  bindPluginContext(value);

  return (
    <QueryClientProvider client={supermeshQueryClient}>
      <PluginContext.Provider value={value}>
        <Panel onContentWidth={width => contentWidth.set(width)} />
      </PluginContext.Provider>
    </QueryClientProvider>
  );
}

export const supermeshAppPlugin: AppPluginAdapter = {
  meta: supermeshMeta,
  renderIcon: SupermeshIcon,
  mountPoints: ["app.sidebar"],
  sidebarItem: (t) => ({
    id: supermeshMeta.id,
    page: "plugin:supermesh",
    icon: supermeshMeta.icon,
    renderIcon: SupermeshIcon,
    label: t(supermeshMeta.title.zh, supermeshMeta.title.en),
    order: 10,
  }),
  sidebarPage: {
    page: "plugin:supermesh",
    render: (props) => <SupermeshPanel {...props} />,
  },
};
