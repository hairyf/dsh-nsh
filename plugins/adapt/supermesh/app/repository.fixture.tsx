import { keymap, mount, signal, Text } from "nsh";
import { QueryClient, QueryClientProvider } from "nsh-query";
import type { DshStore } from "../../../../client/shared/app-store";
import { bindSupermeshStore } from "./apis";
import { bindPluginContext, readPluginContext } from "./config/context";
import { createTranslator } from "./hooks/use-translation";
import { AddRepositoryModal } from "./pages/project/components/add-repository-modal";

mount(() => {
  const scope = signal('["remote","dev","default"]');
  const result = signal("");
  const store = {
    deviceScope: scope,
    pairedComputers: () => [{ connected: true }],
    runtime: () => ({ connected: true, dshPid: 3 }),
    settings: () => ({ lang: "en" }),
    workspaces: () => [
      { name: "Remote repo", path: "/srv/repos/My Repo" },
      { name: "SSH workspace", path: "/other", execHostId: "ssh" },
    ],
    transcript: () => ({}),
    async requestAsync(method: string, args: { method: string; path: string; body: unknown }) {
      if (method !== "dsh/http" || args.method !== "POST" || args.path !== "/api/supermesh/repository")
        throw Error(`Unexpected request: ${method}`);
      result.set(JSON.stringify(args.body));
      return {};
    },
  } as unknown as DshStore;
  bindSupermeshStore(store);
  const context = readPluginContext();
  bindPluginContext({ ...context, ctx: { ...context.ctx, store }, t: createTranslator(() => false) });
  const open = signal(true);
  const close = () => open.set(false);
  keymap.bind("mod+shift+i", () => scope.set('["remote","other","default"]'), { when: "always" });
  return <QueryClientProvider client={new QueryClient()}>
    <If when={open()} else={<Text testID="result">{result()}</Text>}>
      <AddRepositoryModal gitlabHost="https://gitlab.com" onClose={close} onAdded={close} />
    </If>
  </QueryClientProvider>;
});
