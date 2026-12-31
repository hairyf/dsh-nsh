import { mount, signal, Text, View } from "nsh";
import { botApi, type Team } from "../../shared/api";
import { CreateBot } from "../../app/creation/create-bot";

const agents = {
  available: true,
  detected: [
    {
      route: "local-codex-cli",
      name: "Codex",
      version: "codex-cli 0.166.0 (91c3aec)",
      signedIn: false,
      signIn: "codex login",
    },
    {
      route: "local-claude-code",
      name: "Claude Code",
      version: "2.1.0",
      signedIn: true,
      signIn: "claude auth login",
    },
  ],
  profiles: [
    {
      route: "local-codex-cli@dev",
      name: "dev",
      displayName: "Codex 工作配置",
      signedIn: null,
      signIn: "codex login",
    },
    { route: "local-codex-cli@off", name: "不支持的配置", available: false },
  ],
  custom: [{ route: "local-acp-work", name: "自定义工具", command: "work", args: ["--acp"] }],
};

mount(() => {
  const team: Team = { bots: [], revision: 1, models: [{ ref: "deepseek/chat", name: "Chat" }] };
  const created = signal("");
  let refreshes = 0;
  let probedRoute = "";
  const api = botApi({
    requestAsync: async <T,>(_method: string, params?: unknown) => {
      const {
        body: { endpoint, payload },
      } = params as {
        body: {
          endpoint: string;
          payload: { model?: string; route?: string; agentPreset?: string };
        };
      };
      const ok = (value: unknown) => ({ ok: true, value }) as T;
      if (endpoint === "presets") return ok([]);
      if (endpoint === "folders") return ok({ team: "/work", folders: [] });
      if (endpoint === "models") return ok(team.models);
      if (endpoint === "state") return ok(team);
      if (endpoint === "efforts") return ok(null);
      if (endpoint === "local-agents") return ok(agents);
      if (endpoint === "local-agent-refresh") {
        refreshes++;
        if (refreshes === 1) throw Error("刷新失败");
        return ok(refreshes === 2 ? { detected: [], custom: [] } : agents);
      }
      if (endpoint === "local-agent-models") {
        if (!payload.route) throw Error("Missing route");
        probedRoute = payload.route;
        return ok([]);
      }
      if (endpoint === "create-bot") {
        if (payload.model !== probedRoute + "/default" || "agentPreset" in payload)
          throw Error("Unexpected local draft");
        return ok({ id: payload.model });
      }
      throw Error(endpoint);
    },
  });
  return (
    <View style={{ flex: 1 }}>
      <If when={!created()}>
        <CreateBot
          api={api}
          team={team}
          kind="bot"
          t={(zh) => zh}
          created={(id) => created.set(id)}
          cancel={() => {}}
          refresh={() => {}}
          report={(error) => {
            throw error;
          }}
        />
      </If>
      <If when={!!created()}>
        <Text>{created()}</Text>
      </If>
    </View>
  );
});
