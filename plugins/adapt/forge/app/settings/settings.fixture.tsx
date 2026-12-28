import { keymap, mount, signal, Text, View } from "nsh";
import { compactWindow } from "../../../../../client/app/utils/geometry";
import type { DshStore } from "../../../../../client/shared/app-store";
import { forgeMeta } from "../../meta";
import { ForgeSettings } from "./index";

interface Request {
  method: string;
  args: { ns: string; host: string; expectedRevision: number; ops: { op: string; path: string[]; value: string[] }[] };
}

mount(() => {
  const open = signal(true);
  const device = signal(1);
  const github = signal(true);
  const enabled = signal(true);
  const session = signal(true);
  const panel = signal(true);
  const worktree = signal(false);
  const rows = [
    ["forge", "@deepseek-ai/dsh-experimental-forge"],
    ["forge-session", "@deepseek-ai/dsh-experimental-forge-session"],
    ["forge-github", "@deepseek-ai/dsh-experimental-forge-github"],
    ["forge-gitlab", "@deepseek-ai/dsh-forge-gitlab"],
    ["forge-panel", "@deepseek-ai/dsh-experimental-client-ui-forge"],
    ["worktree", "@deepseek-ai/dsh-experimental-worktree"],
    ["tool-worktree", "@deepseek-ai/dsh-experimental-tool-worktree"],
    ["worktree-ui", "@deepseek-ai/dsh-client-ui-worktree"],
  ].map(([rowId, moduleName]) => ({ rowId, moduleName, entryId: "include:" + rowId }));
  const management = {
    busy: () => false,
    incompatiblePlugins: () => ({}),
    pluginChange: async (action: string, args: { id: string; enabled: boolean }) => {
      if (action !== "plugins/toggle" || args.id !== "include:forge-github") throw Error("Unexpected plugin change");
      github.set(args.enabled);
      return true;
    },
    bundles: () => [{ name: forgeMeta.packageName, enabled: enabled(), installed: false, optional: true, availability: "installation", rows }],
    plugins: () => rows.map(row => ({
      ...row, fiberPhase: "active",
      enabled: (row.rowId !== "forge-panel" || panel()) && (row.rowId !== "forge-github" || github()) &&
        (row.rowId !== "worktree-ui" || worktree()) && (row.rowId !== "forge-session" || session()),
    })),
  };
  const config = ["github", "gitlab"].map(forge => ({ ns: "forge-" + forge, revision: 3, value: { hosts: [forge + ".com"] } }));
  const pending = new Map<string, () => void>();
  let writable = true;
  let id = 0;
  let conflict = false;
  let unavailable = false;
  let release: (() => void) | undefined;
  const store = {
    management,
    settings: () => ({ lang: "en" }),
    runtime: () => ({ connected: true, profile: "web", dshPid: device() }),
    deviceScope: () => String(device()),
    engineReady: () => true,
    requestAsync: async (action: string, request: Request & { id: string }) => {
      const { method, args } = request;
      if (action === "dsh/streamOpen" && method === "forgePanel/providerHosts") return String(++id);
      if (action === "dsh/streamRead") {
        if (pending.has(request.id)) {
          await new Promise<void>(resolve => pending.set(request.id, resolve));
          return { items: [] };
        }
        pending.set(request.id, () => {});
        return { items: [{ providers: [{ forge: "gitlab", hosts: ["gitlab.com", "auto.example.test"] }] }] };
      }
      if (action === "dsh/streamClose") {
        pending.get(request.id)?.();
        pending.delete(request.id);
        return;
      }
      if (action !== "dsh/rpc") throw Error(action);
      if (method === "settings/describe") {
        if (unavailable) {
          unavailable = false;
          throw Error("unavailable");
        }
        return { writable, namespaces: [...config, { ns: "worktree", revision: 1, value: { retainOnArchive: true } }] };
      }
      if (method === "forgePanel/hostReadiness") {
        if (args.host === "github.com") return { state: "tool-missing", message: "missing", signIn: null };
        if (args.host === "gitlab.com") return { state: "unauthenticated", message: null, signIn: { command: "glab auth login --hostname gitlab.com" } };
        return { state: "ready", message: null, signIn: null };
      }
      const row = config.find(entry => entry.ns === args.ns);
      if (method !== "settings/mutate" || !writable || !row || args.expectedRevision !== row.revision ||
          args.ops.length !== 1 || args.ops[0].op !== "set" || args.ops[0].path.join(".") !== "hosts") throw Error("Invalid write");
      row.revision++;
      if (conflict) {
        conflict = false;
        throw Error("settings/conflict");
      }
      await new Promise<void>(resolve => { release = resolve; });
      row.value = { hosts: args.ops[0].value };
      return row;
    },
  } as unknown as DshStore;
  keymap.bind({
    "mod+shift+c": () => { conflict = true; },
    "mod+shift+s": () => release?.(),
    "mod+shift+g": () => github.set(!github()),
    "mod+shift+h": () => enabled.set(!enabled()),
    "mod+shift+j": () => session.set(!session()),
    "mod+shift+f": () => panel.set(false),
    "mod+shift+d": () => device.set(2),
    "mod+shift+l": () => { writable = false; },
    "mod+shift+b": () => worktree.set(!worktree()),
    "mod+shift+u": () => { unavailable = true; },
  }, { when: "always", overFocused: true });
  return (
    <View style={{ flex: 1 }}>
      <If when={open()} else={<Text>Closed</Text>}>
        <ForgeSettings store={store} compact={compactWindow()} back={() => open.set(false)} />
      </If>
    </View>
  );
});
