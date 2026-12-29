import { mount, Scroll, signal, View } from "nsh";
import { QueryClient, QueryClientProvider } from "nsh-query";
import { bindSupermeshStore } from "./apis";
import { Button, colors } from "./components/primitives";
import { bindPluginContext, readPluginContext } from "./config/context";
import { createTranslator } from "./hooks/use-translation";
import { Overview } from "./pages/overview/page";
import { createAppStore } from "./store";

mount(() => {
  const sidebar = signal(true);
  const zh = signal(true);
  let paused = false;
  const empty = signal(false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const store = createAppStore();
  bindPluginContext({ ...readPluginContext(), ...store, t: createTranslator(zh) });
  bindSupermeshStore({
    async requestAsync(
      _method: string,
      { path, body }: { path: string; body?: { paused: boolean } },
    ) {
      switch (path) {
        case "/api/supermesh/processing":
          if (body) paused = body.paused;
          return { paused, resumedTriggers: 1 };
        case "/api/supermesh/channel": return empty() ? [] : ["GitHub", "GitLab", "Feishu"].map((name, i) => ({
          id: name.toLowerCase(), kind: name.toLowerCase(), name, status: i < 2 ? "online" : "offline",
        }));
        case "/api/supermesh/ticket/count": return empty() ? {} : { all: 999, queued: 111, running: 222, ready: 333, done: 333 };
        case "/api/supermesh/trigger/stats": return empty() ? { buckets: [] } : {
          received: 984, filtered: 123, rate: 41,
          buckets: Array.from({ length: 24 }, (_, i) => ({ count: [12, 53, 22, 77][i % 4], end: i })),
        };
        case "/api/supermesh/status": return { state: "idle" };
        case "/api/supermesh/pending": return { pendingAsks: [], readyResults: [] };
        case "/api/supermesh/delivery/blocked": return [];
        default: throw new Error(path);
      }
    },
  } as unknown as Parameters<typeof bindSupermeshStore>[0]);
  return <QueryClientProvider client={client}>
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button label="Sidebar" onPress={() => sidebar.update(v => !v)} />
        <Button label="English" onPress={() => zh.update(v => !v)} />
        <Button label="Empty" onPress={() => { empty.update(v => !v); void client.invalidateQueries(); }} />
      </View>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ width: sidebar() ? 290 : 0, backgroundColor: colors.well }} />
        <Scroll style={{ flex: 1, minWidth: 0 }}>
          <View style={{ paddingHorizontal: 36 }}><Overview /></View>
        </Scroll>
      </View>
    </View>
  </QueryClientProvider>;
});
