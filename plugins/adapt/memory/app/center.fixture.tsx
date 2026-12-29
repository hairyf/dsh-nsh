import { mount, platform } from "nsh";
import { Backend } from "dsh-native";
import { Shell } from "../../../../client/app/shell/shell";
import { createDshStore } from "../../../../client/shared/app-store";
import { modeInventory } from "../../bot/mode-inventory";
import type { Memory } from "../controller";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "zh-CN";
  const inventory = modeInventory(true);
  const team = {
    revision: 1,
    mainBotId: "chief",
    bots: [
      { id: "chief", name: "Chief", sessionId: "chief-session", main: true },
      { id: "a", name: "Atlas", sessionId: "s" },
    ],
    rooms: [],
    inbox: { items: [] },
    work: { approvals: [] },
    questions: {},
    models: [],
    prefs: {},
  };
  const base = {
    updated: 1782000000000,
    date: 1782000000000,
    version: 1,
    origin: "manual",
    state: "enabled",
    status: "active",
    tags: [],
    sources: [],
    uses: [],
    revisions: [],
  };
  let rows: Memory[] = [
    {
      id: "a",
      kind: "identity",
      title: "开发者",
      text: "负责桌面和移动端应用开发",
      tags: ["前端", "Rust"],
    },
    { id: "b", kind: "preference", title: "项目工具", text: "使用 Bun 运行仓库脚本" },
    {
      id: "c",
      kind: "context",
      title: "DSH NSH",
      text: "设计统一的记忆中心",
      nextSteps: "验证入口",
      tags: ["项目"],
    },
    {
      id: "d",
      kind: "activity",
      title: "完成界面评审",
      text: "确认记忆范围与入口",
      tags: ["项目"],
    },
    { id: "f", kind: "activity", title: "确定模型", text: "启用向量索引", tags: ["项目"] },
    {
      id: "e",
      kind: "rule",
      title: "使用官方控件",
      text: "复用已有组件",
      origin: "ai",
      state: "pending",
    },
  ].map((row) => ({ ...base, ...row }) as Memory);
  const policy = {
    capture: false,
    recall: true,
    review: false,
    learning: false,
    approval: true,
    analysis: null,
    embedding: "",
  };
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    dispatch(action, args) {
      if (action === "bootstrap") return ok(snapshot);
      if (platform.desktop && action === "remote/gatewayStatus") return ok({ name: "这台电脑" });
      if (action === "plugins/list") return ok(inventory.plugins);
      if (action === "plugins/bundles") return ok(inventory.bundles);
      if (action === "plugins/market" || action === "mcp/status") return ok([]);
      if (action === "mcp/list") return ok({ available: true, revision: "1", servers: [] });
      if (action === "skills/inventory") return ok({ items: [] });
      if (action === "schedules/list") return ok([]);
      if (action === "dsh/http") {
        const { path, body } = JSON.parse(args);
        const reply = (value: unknown) => ok({ ok: true, value });
        if (path === "/api/bot")
          return reply(
            body.endpoint === "state"
              ? team
              : body.endpoint === "chat"
                ? { sessionId: "s", items: [{ kind: "bot", text: "Hello Atlas" }] }
                : { boot: "test", seq: 0, reset: true, notices: [] },
          );
        if (path !== "/api/nsh-memory") return ok(null);
        if (body.action === "scopes")
          return reply([
            { id: "personal", kind: "personal", name: "" },
            { id: "bot:a", kind: "bot", name: "Atlas" },
          ]);
        if (body.action === "settings") return reply({ policy, embeddings: [] });
        if (body.action === "analyze" || body.action === "progress")
          return reply({ state: "running", done: 1, total: 2 });
        if (body.action === "cancel") return reply({ state: "cancelled", done: 1, total: 2 });
        if (body.action === "save")
          rows = [
            { ...base, id: body.id || "new", ...body.entry },
            ...rows.filter((row) => row.id !== body.id),
          ];
        if (body.action === "delete") rows = rows.filter((row) => row.id !== body.id);
        if (body.action === "state")
          rows = rows.map((row) => (row.id === body.id ? { ...row, state: body.value } : row));
        if (body.action === "search")
          return reply(rows.filter((row) => row.text.includes(body.query)).map((row) => row.id));
        return reply({
          rows: body.scope === "bot:a" ? [] : rows,
          share: false,
          revision: 1,
          job: null,
        });
      }
      return ok(null);
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  return <Shell store={store} />;
});
