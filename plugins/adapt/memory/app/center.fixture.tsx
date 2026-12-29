import { host, mount, platform } from "nsh";
import { Backend } from "dsh-native";
import { Shell } from "../../../../client/app/shell/shell";
import { createDshStore } from "../../../../client/shared/app-store";
import { modeInventory } from "../../bot/mode-inventory";
import type { Memory, Version } from "../controller";

mount(() => {
  const snapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.runtime.connected = true;
  snapshot.settings.lang = "zh-CN";
  const inventory = modeInventory(true);
  if (host.params.mesh)
    inventory.plugins.push({
      entryId: "mesh",
      patchId: "mesh",
      moduleName: "dsh-supermesh",
      enabled: true,
      fiberPhase: "active",
    });
  let entries = [{ id: "m", section: "people", content: "接受中文简报", updatedAt: "2026-06-21" }];
  const session = "memory-example";
  const chat = {
    id: session,
    title: "分析会话",
    workspaceId: "default",
    cwd: "D:/default-workspace",
    backend: "dsh",
    state: "idle",
    preset: "default",
    permission: "default",
    updatedAt: Date.now(),
    createdAt: Date.now(),
    messageCount: 1,
    preview: "提取记忆",
  };
  const jobs: {
    session: string;
    requestId: string;
    state: string;
    scope: string;
    done: number;
    total: number;
    saved: number;
  }[] = [];
  const team = {
    revision: 1,
    mainBotId: "chief",
    bots: [
      {
        id: "chief",
        name: "Chief",
        sessionId: "chief-session",
        main: true,
        color: "blue",
        avatar: { shape: "star" },
      },
      { id: "a", name: "Atlas", sessionId: "s", color: "green", avatar: { shape: "sprout" } },
    ],
    rooms: [
      {
        id: "team",
        name: "客户端小组",
        members: ["a", "chief"],
        sessionId: "team-room",
        named: true,
        admin: "chief",
        mode: "admin",
      },
    ],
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
  const trip = {
    ...base,
    id: "long",
    kind: "context",
    title: "汕头周末旅行",
    status: "paused",
    tags: ["旅行", "汕头", "摄影"],
    nextSteps: "确认南澳岛的公交时刻表",
    openQuestions: "是否需要提前预订往返车票？",
  };
  const roles = [
    ["开源维护者", "维护跨平台桌面工具和插件"],
    ["技术作者", "编写中文开发手册和上手指南"],
    ["代码评审人", "负责合并前的接口与兼容性检查"],
    ["摄影爱好者", "喜欢用相机记录城市街景"],
    ["骑行者", "周末参加近郊骑行"],
    ["设计协作者", "与设计师一起评审移动端交互"],
    ["旅行策划人", "安排家庭旅行路线与住宿"],
    ["社区志愿者", "组织本地开发者见面会"],
    ["团队导师", "为新同事提供入职指导"],
    ["产品负责人", "梳理客户端需求与迭代计划"],
    ["译者", "参与技术文档的中英翻译"],
    ["读书会成员", "每月分享一本非虚构作品"],
  ];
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
    ...roles.map(([title, text], index) => ({
      id: "role-" + index,
      kind: "identity",
      identityType: index < 3 ? "professional" : "personal",
      title,
      text,
    })),
    {
      ...trip,
      version: 3,
      text: [
        "计划周五晚上出发，周日在南澳岛看日出后返程。酒店暂定在老城区，方便步行到小公园拍摄骑楼。",
        "周六上午沿开埠文化街区散步，午后参观侨批文物馆。傍晚在海滨长廊拍摄日落，晚餐想尝试当地的牛肉火锅。",
        "周日去南澳岛的行程取决于天气和交通。若遇大风或降雨，就改为参观市博物馆和附近的书店。",
        "同行朋友的休假日期尚未确定，暂缓预订酒店。",
      ].join("\n"),
      revisions: [
        { ...trip, version: 2, text: "增加南澳岛日出拍摄计划", updated: base.updated - 86400000 },
        { ...trip, version: 1, text: "周末去汕头看骑楼", updated: base.updated - 172800000 },
      ],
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
    async dispatchAsync(action, args) {
      if (
        host.params.delayDelete &&
        action === "dsh/http" &&
        JSON.parse(args).body?.action === "delete"
      )
        await new Promise<void>((resolve) => setTimeout(resolve, 650));
      return this.dispatch(action, args);
    },
    dispatch(action, args) {
      if (action === "sessions/list") return ok(jobs.length ? [chat] : []);
      if (action === "sessions/get")
        return ok({
          ...store.conversation(),
          ...chat,
          sessionId: session,
          items: jobs.map(({ requestId }, index) => ({
            id: requestId,
            seq: index + 1,
            turn: index + 1,
            role: "user",
            text: "分析历史会话并提取记忆",
            requestId,
            timestamp: Date.now(),
            tools: [],
            attachments: [],
            dshUiBlocks: [],
            dshAppBlocks: [],
            versionIndex: 1,
            versionCount: 1,
          })),
        });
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
        if (path === "/api/supermesh/main-agent") return ok([{ id: "main", name: "Alpha" }]);
        if (path === "/api/supermesh/main-agent/main/memory") {
          if (body?.upsert)
            entries = [
              { ...body.upsert, id: body.upsert.id ?? "m2", updatedAt: "2026-06-22" },
              ...entries.filter((entry) => entry.id !== body.upsert.id),
            ];
          if (body?.deleteId) entries = entries.filter((entry) => entry.id !== body.deleteId);
          return ok({
            mainAgentId: "main",
            entries,
            quota: { maxEntries: 40, maxEntryChars: 500, maxTotalChars: 8000, totalChars: 20 },
          });
        }
        if (path !== "/api/nsh-memory") return ok(null);
        if (body.action === "scopes")
          return reply([
            { id: "personal", kind: "personal", name: "" },
            { id: "workspace:default", kind: "workspace", name: "default-workspace" },
            { id: "workspace:desktop", kind: "workspace", name: "桌面开发" },
            ...team.bots.map(({ id, name }) => ({ id: "bot:" + id, kind: "bot", name })),
            ...team.rooms.map(({ id, name }) => ({ id: "room:" + id, kind: "room", name })),
          ]);
        if (body.action === "settings") return reply({ policy, embeddings: [] });
        if (body.action === "analyze") {
          const job = {
            ...body,
            session,
            requestId: "memory:" + jobs.length,
            state: jobs.length ? "done" : "running",
            done: jobs.length ? 2 : 1,
            total: 2,
            saved: 1,
          };
          jobs.push(job);
          return reply(job);
        }
        if (body.action === "cancel" || body.action === "progress") {
          const job = jobs.find((item) => item.requestId === body.requestId);
          if (job && body.action === "cancel") job.state = "cancelled";
          return reply(job);
        }
        if (body.action === "save" || body.action === "rollback") {
          const current = rows.find((row) => row.id === body.id);
          const entry =
            body.action === "save"
              ? body.entry
              : current?.revisions.find((row) => row.version === body.target);
          if (!entry) return ok({ ok: false, error: "conflict" });
          const revisions: Version[] = [];
          if (current) {
            const { revisions: prior, ...previous } = current;
            revisions.push(previous, ...prior);
          }
          rows = [
            {
              ...base,
              ...current,
              ...entry,
              id: body.id || "new",
              version: (body.version ?? 0) + 1,
              revisions,
            },
            ...rows.filter((row) => row.id !== body.id),
          ];
        }
        if (body.action === "delete") rows = rows.filter((row) => row.id !== body.id);
        if (body.action === "state")
          rows = rows.map((row) => (row.id === body.id ? { ...row, state: body.value } : row));
        if (body.action === "search")
          return reply(
            rows
              .filter((row) =>
                [row.title, row.text, ...row.tags].some((value) => value.includes(body.query)),
              )
              .map((row) => row.id),
          );
        return reply({
          rows: body.scope === "personal" ? rows : [],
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
