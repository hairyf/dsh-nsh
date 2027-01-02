import type { DshStore, TuiManager, TuiPluginAdapter } from "@dsh-nsh/extensions";
import { localized } from "../../../../client/tui/utils/locale";
import { connectorsMeta } from "../meta";
import { createMcpManager, mcpDraft } from "../shared/manager";

function create(store: DshStore): TuiManager {
  const m = createMcpManager(store);
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  return {
    loading: m.loading,
    error: m.error,
    refresh: m.refresh,
    fields: () => (m.revision() ? ["name", "transport", "commandOrUrl"] : []),
    defaults: () => ({ transport: "streamable-http" }),
    async save(data) {
      const revision = m.revision();
      if (revision === null || m.loading()) return false;
      const transport = data.transport.trim();
      if (transport !== "stdio" && transport !== "streamable-http") {
        store.showNotice("MCP", "stdio / streamable-http", "warning");
        return false;
      }
      return m.saveServer(
        {
          ...mcpDraft(),
          name: data.name.trim(),
          transport,
          [transport === "stdio" ? "command" : "url"]: data.commandOrUrl.trim(),
        },
        revision,
      );
    },
    entries() {
      const revision = m.revision();
      return [
        ...m.servers().map((server) => {
          const enable = server.state === "off";
          const actions = [];
          if (revision !== null) {
            actions.push({
              label: enable ? t("Enable", "启用") : t("Disable", "停用"),
              confirm: true,
              run: () => void m.toggleServer(server.id, enable, revision),
            });
            if (!server.inherited)
              actions.push({
                label: t("Remove", "移除"),
                confirm: true,
                run: () => void m.deleteServer(server.id, revision),
              });
          }
          return {
            title: server.name,
            detail: [server.raw?.transport, server.state, server.error].filter(Boolean).join("  "),
            actions,
          };
        }),
        ...m.status().map((row) => ({
          title: row.name + "  " + row.status.state,
          detail: row.status.lastError ?? row.status.reason,
          actions: row.configured
            ? [
                {
                  label: t("Restart", "重启"),
                  confirm: true,
                  run: () => void m.restartServer(row.name),
                },
              ]
            : [],
        })),
      ];
    },
    panelEntries: () => [
      ...m.servers().map((server) => ({
        id: server.id,
        label: (server.state === "off" ? "○ " : "● ") + server.name,
        detail: [
          server.raw?.transport,
          server.state,
          server.error,
          m.status().find((row) => row.name === server.name)?.status.state,
        ]
          .filter(Boolean)
          .join(" · "),
      })),
      ...m
        .status()
        .filter((row) => !m.servers().some((server) => server.name === row.name))
        .map((row) => ({
          id: "status:" + row.name,
          label: row.name,
          detail: [row.status.state, row.status.lastError, row.status.reason]
            .filter(Boolean)
            .join(" · "),
        })),
    ],
  };
}

export const connectorsTuiPlugin: TuiPluginAdapter = {
  meta: connectorsMeta,
  mountPoints: ["tui.management", "tui.side-panel"],
  management: { id: "mcp", title: "MCP", configure: ["Configure MCP…", "配置 MCP…"], create },
};
