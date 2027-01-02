import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { keymap, mount, windowSize } from "nsh";
import { Plugins } from "../../../../client/app/pages/extensions";
import type { DshStore } from "../../../../client/shared/app-store";
import { createManagement } from "../../../../client/shared/management";
import { connectors } from "../shared/catalog";
import { connectorsMeta } from "../meta";

mount(() => {
  const [feishu, wecom] = connectors;
  const dshVersion = "0.4.0-rc.1";
  const runtime = () => ({ profile: "fixture", dshPid: 1, connected: true, dshVersion });
  const settings = () => ({ lang: "en" });
  let enabled = true;
  let connected = true;
  let watches = 0,
    closes = 0;
  let signedIn = false;
  let installed = false;
  const bridge = {
    snapshot: { settings: settings() },
    showNotice() {},
    async callAsync() {
      return [];
    },
    async requestAsync(method: string, params: Record<string, unknown>) {
      switch (method) {
        case "plugins/bundles":
          return [
            { name: connectorsMeta.packageName, enabled: connected, installed: true, rows: [] },
            { name: feishu.name, enabled, installed: true, rows: [] },
            ...(installed ? [{ name: wecom.name, enabled: true, installed: true, rows: [] }] : []),
          ];
        case "mcp/status":
        case "plugins/list":
        case "plugins/market":
          return [];
        case "plugins/registries":
          return {};
        case "plugins/inspect":
          return {
            kind: "registry",
            status: "accepted",
            name: wecom.name,
            version: dshVersion,
            bundle: true,
          };
        case "plugins/install":
          if (params.spec !== wecom.name + "@" + dshVersion) throw Error("Expected pinned release");
          installed = true;
          return { application: "applied" };
        case "plugins/toggleBundle":
          if (params.name !== feishu.name) throw Error("Unexpected bundle");
          enabled = params.enabled === true;
          return { application: "applied" };
        case "connectorAccounts/watch":
          watches++;
          return {
            accounts: [
              {
                key: "mcp:feishu",
                packageName: feishu.name,
                copy: {
                  title: "Feishu account",
                  hint: "Account is managed by the Host",
                  activation: {
                    title: "Connect Feishu?",
                    body: "Link your account.",
                    connect: "Connect",
                  },
                },
                display: {
                  status: signedIn ? "Signed in" : "Signed out",
                  phase: signedIn ? "connected" : "disconnected",
                  connect: { kind: "start", operation: "login" },
                  notes: [],
                  buttons: signedIn
                    ? [
                        {
                          label: "Disconnect",
                          command: { kind: "start", operation: "logout" },
                          confirm: {
                            title: "Disconnect?",
                            body: "Sign out of Feishu?",
                            label: "Sign out",
                          },
                        },
                      ]
                    : [{ label: "Sign in", command: { kind: "start", operation: "login" } }],
                },
                result: { id: signedIn ? "login" : "logout" },
              },
            ],
          };
        case "connectorAccounts/start":
          if (params.key !== "mcp:feishu") throw Error("Unexpected account");
          signedIn = params.operation === "login";
          return params.operation;
        case "connectorAccounts/close":
          closes++;
          return null;
        case "mcp/list":
          return { available: true, revision: "v1", servers: [] };
        default:
          throw Error(method);
      }
    },
  };
  const management = createManagement(bridge as unknown as Parameters<typeof createManagement>[0]);
  const store = {
    ...bridge,
    settings,
    runtime,
    management,
    activeSessionId: () => null,
    engineReady: () => true,
    deviceScope: () => "fixture",
  } as unknown as DshStore;
  keymap.bind(
    "mod+shift+5",
    () => {
      if (!connected && (watches !== 1 || closes !== 1))
        throw Error("Expected one closed account watch");
      connected = !connected;
      management.bundles.update((items) =>
        items.map((item) =>
          item.name === connectorsMeta.packageName ? { ...item, enabled: connected } : item,
        ),
      );
    },
    { when: "always", overFocused: true },
  );
  startBuiltins(store, [{ metadata, ...plugin }]);
  return (
    <Plugins
      initialTab="connectors"
      store={store}
      compact={windowSize().width < 700}
      navigate={() => {}}
    />
  );
});
