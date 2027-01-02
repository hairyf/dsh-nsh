import { batch, host, keymap, mount, signal } from "nsh";
import { compactWindow } from "../../../../client/app/utils/geometry";
import { createManagement } from "../../../../client/shared/management";
import type { DshStore } from "../../../../client/shared/app-store";
import type { McpDraft, McpServer } from "../../../../client/shared/contracts/management";
import { Plugins } from "../../../../client/app/pages/extensions";

import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata, connectorsMeta } from "../meta";
import * as plugin from "../apply";

mount(() => {
  const settings = () => ({ lang: host.params.importPaths ? "zh-CN" : "en" });
  const remote = signal(false);
  let reads = 0,
    scans = 0;
  let servers: McpServer[] = [];
  const http = (id: string, name: string, url = "https://example.invalid/mcp"): McpServer => ({
    id,
    name,
    inherited: false,
    state: "on",
    raw: { transport: "streamable-http", url },
  });
  const bridge = {
    snapshot: { settings: settings() },
    async requestAsync(
      action: string,
      args: {
        picks: { id: string; digest: string }[];
        revision: string;
        id?: string;
        enabled: boolean;
        draft: McpDraft;
      },
    ) {
      if (action === "plugins/bundles")
        return [{ name: connectorsMeta.packageName, enabled: true, installed: true, rows: [] }];
      if (action === "mcp/probe") return { ok: true, toolNames: ["find"] };
      if (action === "files/list" || action === "mcp/status") return [];
      if (action === "connectorAccounts/watch") return { accounts: [] };
      if (action === "connectorAccounts/close") return null;
      if (action === "mcp/scanImports") {
        if (host.params.importPaths) {
          return [
            {
              kind: "codex",
              path: "C:\\Users\\example\\.codex\\config.toml",
              state: "read",
              servers: [
                {
                  id: "repl",
                  digest: "1",
                  name: "node_repl",
                  disabled: false,
                  command:
                    "C:\\Program Files\\WindowsApps\\Example App\\resources\\runtime\\bin\\node_repl.exe",
                },
                { id: "docs", digest: "2", name: "nsh_docs", disabled: false },
              ],
            },
            {
              kind: "claude-code",
              path: "C:\\Users\\example\\.claude.json",
              state: "read",
              servers: [
                {
                  id: "react",
                  digest: "3",
                  name: "heroui-react",
                  disabled: false,
                  project: "D:/projects/oss/diana",
                  blocked: { kind: "directory" },
                },
              ],
            },
            {
              kind: "kimi-code",
              path: "C:\\Users\\example\\.kimi-code\\mcp.json",
              state: "missing",
            },
            { kind: "zcode", path: "/home/example/.zcode/mcp.json", state: "missing" },
            { kind: "antigravity", path: "/home/example/.antigravity/mcp.json", state: "missing" },
          ];
        }
        if (!scans++) throw Error("Unavailable");
        return [
          {
            kind: "codex",
            path: "/home/config.toml",
            state: "read",
            servers: [
              { id: "first", digest: "1", name: "Docs", disabled: false },
              { id: "clone", digest: "2", name: "docs", disabled: false },
              {
                id: "blocked",
                digest: "3",
                name: "Unsupported",
                disabled: false,
                blocked: { kind: "Unsupported transport" },
              },
            ],
          },
          {
            kind: "claude-code",
            path: "/home/claude.json",
            state: "read",
            servers: [
              {
                id: "second",
                digest: "4",
                name: "Tickets",
                disabled: false,
                project: "/projects",
                command: "tickets --stdio",
              },
            ],
          },
        ];
      }
      if (action === "mcp/importDetected") {
        if (
          JSON.stringify(args.picks) !==
          JSON.stringify([
            { id: "clone", digest: "2" },
            { id: "second", digest: "4" },
          ])
        )
          throw Error("Wrong picks");
        servers = [http("clone", "docs"), { ...http("second", "Tickets"), inherited: true }];
        return args.picks.map(({ id }) => ({ id, status: "imported" }));
      }
      if (action.startsWith("plugins/")) return [];
      if (action === "mcp/list") {
        if (!reads++) return null;
        return { available: true, revision: "v" + reads, servers };
      }
      if (args.revision !== "v" + reads) throw Error("Stale revision");
      if (action === "mcp/save") {
        const server = http(args.id ?? "saved", args.draft.name, args.draft.url);
        servers = args.id
          ? servers.map((row) => (row.id === args.id ? server : row))
          : [...servers, server];
        return null;
      }
      if (action === "mcp/toggle") {
        servers = servers.map((row) =>
          row.id === args.id ? { ...row, state: args.enabled ? "on" : "off" } : row,
        );
        return null;
      }
      if (action === "mcp/delete") {
        servers = servers.filter((row) => row.id !== args.id);
        return null;
      }
      throw Error("Unexpected request");
    },
    showNotice() {},
  };
  const management = createManagement(bridge as unknown as Parameters<typeof createManagement>[0]);
  keymap.bind(
    "mod+shift+4",
    () =>
      batch(() => {
        remote.set(!remote());
        management.resetDevice();
      }),
    { when: "always", overFocused: true },
  );
  const store = {
    settings,
    runtime: () => ({ connected: true }),
    management,
    ...bridge,
    engineReady: () => true,
    activeSessionId: () => null,
    deviceScope: () => (remote() ? '["remote","peer","default"]' : '["local","","default"]'),
    workspaces: () => [],
    transcript: () => ({ cwd: "/projects" }),
  } as unknown as DshStore;
  startBuiltins(store, [{ metadata, ...plugin }]);
  return (
    <Plugins initialTab="connectors" store={store} navigate={() => {}} compact={compactWindow()} />
  );
});
