import { afterEach, expect, test } from "bun:test";
import { openStore } from "./store.mjs";
import { completedMessages, memoryService } from "./service.mjs";
import { embeddings } from "./models.mjs";
import { botBridge } from "../../bot/server/memory.mjs";

const owner = { kind: "user", rpcId: "24baf721-67ef-4791-9d49-d43d7fb88f19" };
const user = (text, source = owner) => ({ source, content: [{ type: "text", text }] });
const session = { id: "classic", header: { id: "classic", createdAt: 1 } };
const log = {
  session: session.header,
  inheritedEventCount: 0,
  events: [
    { seq: 1, type: "turn/start", data: { turn: 1 } },
    { seq: 2, time: 200, type: "user/message", data: user("改用官方组件") },
    { seq: 3, time: 201, type: "assistant/message", data: { message: user("已完成") } },
    { seq: 4, type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } },
  ],
};
let service;
afterEach(() => service?.close());
function setup(extract = async () => [], embed = async () => []) {
  const store = openStore(":memory:");
  const chats = [];
  const ctx = {
    workspaceController: {
      initializeDefault: async () => ({ workspace: { workspaceId: "default" } }),
    },
    sessionController: {
      create: async (entry) => {
        chats.push(entry);
        return entry;
      },
      rename: async ({ title }) => {
        chats.at(-1).title = title;
      },
      prompt: async ({ sessionId, requestId, content }) => {
        const agent = {
          session: {
            id: sessionId,
            append: (_, message) => {
              chats.at(-1).prompt = message;
            },
          },
        };
        void service.analysis.step({
          agent,
          messages: [{ content, source: { kind: "user", rpcId: requestId } }],
          signal: new AbortController().signal,
        });
        return { accepted: true };
      },
    },
    workspaceRegistry: {
      list: () => [{ id: "repo", title: "Demo" }],
      resolveBySession: (id) => (id === "classic" ? { id: "repo" } : undefined),
    },
    sessionQuery: { listSessions: async () => [session], readSession: async () => log },
  };
  const native = { bot: [{ scope: "team", text: "TEAM", topic: null }], room: [] };
  const calls = [];
  const bridge = botBridge({
    createSharedFetchHandler: () => ({
      async fetch(request) {
        const { endpoint, payload } = await request.json();
        calls.push({ endpoint, payload });
        if (endpoint === "state")
          return Response.json({
            ok: true,
            value: {
              workspaceId: "repo",
              bots: [{ id: "b", sessionId: "bot" }],
              rooms: [{ id: "r", sessionId: "room", parts: ["member"] }],
            },
          });
        const kind = payload.botId ? "bot" : "room";
        if (endpoint === "chat") {
          return Response.json({
            ok: true,
            value: {
              sessionId: "bot",
              cursor: null,
              items: [
                { kind: "bot", time: 100, text: "welcome" },
                { kind: "user", time: 110, text: "project preference" },
              ],
            },
          });
        }
        const entries = native[kind];
        if (endpoint === "memory-add") entries.push(payload);
        if (endpoint === "memory-edit")
          entries.find((item) => item.text === payload.text).text = payload.next;
        if (endpoint === "memory-forget")
          entries.splice(
            entries.findIndex((item) => item.text === payload.text),
            1,
          );
        return Response.json({ ok: true, value: { entries } });
      },
    }),
  });
  service = memoryService(ctx, store, bridge, {
    extract,
    embed,
    choices: () => [{ id: "vector" }],
  });
  const run = (scope, action, params) => service.request({ scope, action, ...params });
  const save = (scope, text, kind = "preference") => run(scope, "save", { entry: { text, kind } });
  const recall = (id, source = owner) =>
    service.recall(
      { id, header: { id } },
      [user("安装依赖", source)],
      1,
      new AbortController().signal,
    );
  return { store, run, save, recall, native, calls, chats, ctx };
}

test("workspace facts override conflicting personal preferences and Bot grants stay per owner", async () => {
  const { save, recall, run, native } = setup();
  await save("personal", "以后所有项目使用 Bun");
  await save("personal", "使用中文回答");
  await save("workspace:repo", "本项目使用 pnpm");
  await save("bot:b", "BOT ONLY");
  await save("room:r", "GROUP ONLY");
  const classic = await recall("classic");
  expect(classic).toContain("pnpm");
  expect(classic).not.toContain("Bun");
  expect(classic).not.toContain("ONLY");
  expect(await recall("other")).toContain("Bun");
  expect(await recall("bot")).toContain("BOT ONLY");
  expect(await recall("bot")).toContain("pnpm");
  expect(await recall("bot")).not.toContain("中文");
  await run("bot:b", "share", { value: true });
  expect(await recall("bot")).toContain("中文");
  const room = await recall("member", { kind: "bot", role: "room", roomId: "r" });
  expect(room).toContain("GROUP ONLY");
  const group = await service.prepare(
    { id: "member", header: {} },
    [
      user("private", { kind: "ds-bot-own-memory" }),
      user("shared", { kind: "ds-bot-group-memory" }),
      user("group question", { kind: "bot", role: "room", roomId: "r" }),
    ],
    2,
    new AbortController().signal,
  );
  expect(group.messages.map((message) => message.content[0].text)).toEqual([
    "shared",
    "group question",
  ]);
  for (const value of ["pnpm", "中文", "BOT ONLY", "TEAM"]) expect(room).not.toContain(value);
  expect(await recall("classic", { ...owner, principal: {} })).toBe("");
  expect(await recall("other", { kind: "user", rpcId: "send-abcd" })).toBe("");
  await expect(run("bot:missing", "list")).rejects.toThrow("unavailable");
  const bot = await run("bot:b", "list");
  expect(bot.rows).toHaveLength(1);
  await run("bot:b", "clear", { confirm: "bot:b", revision: bot.revision });
  expect(native.bot.map((row) => row.text)).toEqual(["TEAM"]);
  expect(native.room).toHaveLength(1);
});

test("concurrent edits check revisions, rollback restores content and stale clear fails", async () => {
  const { run, save } = setup();
  const {
    rows: [first],
    revision,
  } = await save("personal", "first");
  const update = () =>
    run("personal", "save", { ...first, entry: { text: "second", kind: first.kind } });
  const [a, b] = await Promise.allSettled([update(), update()]);
  expect([a.status, b.status]).toEqual(["fulfilled", "rejected"]);
  const row = a.value.rows[0];
  expect(row.revisions[0].text).toBe("first");
  expect(
    (await run("personal", "rollback", { id: row.id, version: row.version, target: 1 })).rows[0]
      .text,
  ).toBe("first");
  await expect(run("personal", "clear", { confirm: "personal", revision })).rejects.toThrow(
    "conflict",
  );
});

test("completed owner turns only, candidate approval, recall history, disable and incremental analysis", async () => {
  let requests = 0;
  const { run, recall } = setup(async () => {
    requests++;
    return [{ kind: "rule", source: 0, text: "使用官方组件", correction: true }];
  });
  const scope = "workspace:repo";
  await service.completed(session, 1);
  expect(requests).toBe(0);
  await run(scope, "policy", { change: { learning: true } });
  await service.completed(session, 1);
  await service.completed(session, 1);
  expect(requests).toBe(1);
  const [item] = (await run(scope, "list")).rows;
  expect(item.sources[0].seq).toBe(2);
  expect(item.state).toBe("pending");
  expect(await recall("classic")).toBe("");
  await run(scope, "state", { id: item.id, version: 1, value: "enabled" });
  expect(await recall("classic")).toContain("官方组件");
  expect((await run(scope, "list")).rows[0].uses[0].session).toBe("classic");
  await run(scope, "state", { id: item.id, version: 2, value: "disabled" });
  expect(await recall("classic")).toBe("");
  expect(completedMessages({ ...log, inheritedEventCount: 3 })).toHaveLength(0);
  expect(completedMessages({ ...log, events: log.events.slice(0, -1) })).toHaveLength(0);
});

test("manual analysis honors time range, cancellation, cancellation after clear, failure and retry", async () => {
  let fail = true,
    hold = false,
    calls = 0;
  const { run, store, chats } = setup(async () => {
    calls++;
    if (fail) throw Error("offline");
    if (hold) await Bun.sleep(15);
    return [{ source: 0, text: "使用组件", kind: "preference" }];
  });
  const scope = "workspace:repo";
  const analyze = (from = 0) => run(scope, "analyze", { from, to: 500 });
  const finish = async () => {
    for (let i = 0; i < 100; i++) {
      const job = await run(scope, "progress");
      if (job.state !== "running") return job.state;
      await Bun.sleep(2);
    }
    throw Error("timeout");
  };
  const scan = await analyze(300);
  expect(chats[0]).toMatchObject({
    workspaceId: "default",
    title: "分析会话",
    sessionId: scan.session,
  });
  expect(await finish()).toBe("done");
  expect(calls).toBe(0);
  await analyze();
  expect(await finish()).toBe("failed");
  expect((await run(scope, "progress")).reason).toBe("model");
  fail = false;
  hold = true;
  await analyze();
  await run(scope, "cancel");
  expect(await finish()).toBe("cancelled");
  await analyze();
  await Bun.sleep(2);
  await run(scope, "clear", { confirm: scope, revision: store.load(scope).revision });
  expect(await finish()).toBe("cancelled");
  expect(store.load(scope).rows).toHaveLength(0);
  hold = false;
  await analyze();
  expect(await finish()).toBe("done");
  const count = calls;
  await analyze();
  expect(await finish()).toBe("done");
  expect(calls).toBe(count);
  expect(store.load(scope).rows).toHaveLength(1);
});

test("a rejected analysis retry keeps the original turn available for another retry", async () => {
  let fail = true;
  const { run, ctx, chats } = setup(async () => {
    if (fail) throw Error("offline");
    return [];
  });
  const scope = "personal";
  const range = { from: 0, to: 500 };
  const first = await run(scope, "analyze", range);
  expect(chats[0].prompt.content[0].text).toContain("全局记忆");
  const retry = { ...range, session: first.session, requestId: first.requestId };
  const result = async (requestId) => {
    for (let i = 0; i < 100; i++) {
      const job = await run(scope, "progress", { session: first.session, requestId });
      if (job.state !== "running") return job;
      await Bun.sleep(2);
    }
    throw Error("timeout");
  };
  expect((await result(first.requestId)).state).toBe("failed");
  const prompt = ctx.sessionController.prompt;
  ctx.sessionController.prompt = async () => ({ accepted: false });
  await expect(run(scope, "analyze", retry)).rejects.toThrow("unavailable");
  expect((await run(scope, "progress")).requestId).toBe(first.requestId);
  ctx.sessionController.prompt = prompt;
  fail = false;
  ctx.sessionQuery.listSessions = async () => [
    session,
    { header: { id: first.session, createdAt: 1 } },
  ];
  const next = await run(scope, "analyze", { ...retry, language: "en" });
  expect(chats[0].prompt.content[0].text).toContain("Global memory");
  expect(next.session).toBe(first.session);
  expect(next.requestId).not.toBe(first.requestId);
  expect(await result(next.requestId)).toMatchObject({ state: "done", total: 1 });
  expect(await result(first.requestId)).toMatchObject({ state: "failed", reason: "model" });
  expect(chats).toHaveLength(1);
});

test("Bot history starts with user evidence and only writes to its native owner", async () => {
  const { run, native } = setup(async (batch) => [
    { source: 0, text: batch[0].text, kind: "preference", personal: true },
  ]);
  await run("bot:b", "analyze", { from: 0, to: 200 });
  for (let i = 0; i < 100 && (await run("bot:b", "progress")).state === "running"; i++)
    await Bun.sleep(2);
  expect((await run("bot:b", "progress")).state).toBe("done");
  expect(native.bot.map((row) => row.text)).toEqual(["TEAM", "project preference"]);
  expect((await run("bot:b", "list")).rows[0].sources[0].time).toBe(110);
  expect((await run("personal", "list")).rows).toHaveLength(0);
});

test("semantic search populates a model-specific index, with keyword fallback", async () => {
  const config = {
    api: "openai-completions",
    baseURL: "http://localhost",
    models: [{ id: "chat" }, { id: "bge-m3" }],
  };
  expect(embeddings({ provider: config })).toHaveLength(1);
  const { run, save } = setup(undefined, async (model, values) =>
    model ? values.map(() => ({ model, values: [1, 0] })) : [],
  );
  await save("personal", "自行车", "activity");
  const search = (query) => run("personal", "search", { query });
  expect(await search("cycling")).toHaveLength(0);
  await run("personal", "policy", { change: { embedding: "vector" } });
  expect(
    await service.recall(session, [user("cycling")], 1, new AbortController().signal),
  ).toContain("自行车");
  expect(await search("cycling")).toHaveLength(1);
  await run("personal", "policy", { change: { embedding: "" } });
  expect(await search("自行")).toHaveLength(1);
});

test("instructions and approvals take precedence over inferred rules", async () => {
  const { run, recall, store } = setup(async () => [
    { kind: "rule", text: "使用 pnpm", source: 0 },
  ]);
  const scope = "workspace:repo";
  const first = await run(scope, "save", { entry: { text: "使用 Bun", kind: "rule", date: 100 } });
  store.update(scope, (doc) => {
    doc.rows[0].origin = "ai";
  });
  await run(scope, "policy", { change: { learning: true } });
  await service.completed(session, 1);
  const rows = (await run(scope, "list")).rows;
  const pending = rows.find((row) => row.state === "pending");
  expect(await recall("classic")).toContain("Bun");
  const approved = await run(scope, "state", {
    id: pending.id,
    version: pending.version,
    value: "enabled",
  });
  expect(approved.rows.find((row) => row.id === first.rows[0].id).state).toBe("disabled");
  expect(await recall("classic")).toContain("pnpm");
  const signal = new AbortController().signal;
  const instructions = user("AGENTS.md\n使用 npm", { kind: "agent-instructions" });
  expect(await service.recall(session, [user("test"), instructions], 3, signal)).toBe("");
  const prior = {
    ...session,
    deriveMessages: () => [user("使用 pnpm", { kind: "skill-invocation" })],
  };
  expect(await service.recall(prior, [user("test")], 4, signal)).toBe("");
});

test("room relays exclude private snapshots even when the team is unavailable", async () => {
  const { run, save } = setup();
  await save("personal", "private preference");
  await run("bot:b", "share", { value: true });
  const messages = [
    user("private", { kind: "ds-bot-own-memory" }),
    user("group", { kind: "ds-bot", role: "room", roomId: "r" }),
  ];
  const response = await service.prepare(
    { id: "bot", header: {} },
    messages,
    1,
    new AbortController().signal,
  );
  expect(response.messages).toEqual([messages[1]]);
  expect(response.text).toBe("");
  const external = await service.prepare(
    { id: "bot", header: {} },
    [user("test", { ...owner, via: "external" })],
    1,
    new AbortController().signal,
  );
  expect(external.text).toBe("");
  const aborted = await service.prepare(
    { id: "other", header: {} },
    messages,
    2,
    AbortSignal.abort(),
  );
  expect(aborted.messages).toEqual([messages[1]]);
});
