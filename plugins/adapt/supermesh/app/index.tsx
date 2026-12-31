import { cleanup, signal } from "nsh";
import { SupermeshIcon } from "./icon";
import { supermeshNotifications } from "./notifications";
import { QueryClient, QueryClientProvider } from "nsh-query";
import type { AppPluginAdapter, SidebarPluginPageProps } from "../../../../client/inject/app-types";
import { supermeshMeta } from "../meta";
import { bindSupermeshStore, isTransientApiError } from "./apis";
import { bindPluginContext, PluginContext } from "./config/context";
import { createTranslator } from "./hooks/use-translation";
import { Panel } from "./panel";
import { createAppStore } from "./store";
import type { ClientContext } from "./types/context";

export function SupermeshPanel(props: SidebarPluginPageProps) {
  const owner = () => JSON.stringify([props.store.deviceScope(), props.store.runtime().dshPid]);
  return (
    <Each of={[owner()]} key={(id) => id}>
      {() => <DevicePanel {...props} />}
    </Each>
  );
}

function DevicePanel(props: SidebarPluginPageProps) {
  const supermeshQueryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (attempt, error) => attempt < 5 && isTransientApiError(error),
        retryDelay: (attempt) => Math.min(250 * 2 ** attempt, 2_000),
        refetchOnWindowFocus: false,
      },
    },
  });
  const unbind = bindSupermeshStore(props.store);
  let disposed = false;
  cleanup(() => {
    disposed = true;
    unbind();
    supermeshQueryClient.clear();
  });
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
      beginNavigation: () => ({
        get aborted() {
          return disposed;
        },
      }),
    },
    uiWorkspace: {
      openSession,
    },
    navigate: (page: string) => props.navigate(page as any),
  };

  const value = { ctx, t, useStore: appStore.useStore, actions: appStore.actions };
  cleanup(bindPluginContext(value));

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
  notificationOptions: [
    {
      id: "supermesh",
      title: ["Supermesh 消息", "Supermesh messages"],
      detail: [
        "接收编排、接待和执行会话的通知",
        "Notify for orchestration, reception and worker sessions",
      ],
      defaultValue: false,
    },
  ],
  notificationFilter: supermeshNotifications,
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
