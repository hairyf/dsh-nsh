import test from "node:test";
import assert from "node:assert/strict";
import { approvals, botApi, pendingItems, roster } from "../../shared/api.ts";

function bridge(handle) {
  return botApi({
    requestAsync: async (method, req) => {
      assert.equal(method, "dsh/http");
      assert.equal(req.method, "POST");
      assert.equal(req.path, "/api/bot");
      return { ok: true, value: await handle(req.body.endpoint, req.body.payload) };
    },
  });
}

test("full and live team snapshots share photos, refresh previews and respect section-scoped pins", async () => {
  const snapshot = {
    revision: 1,
    liveKey: "L",
    modelsKey: "M",
    sections: [{ id: "ops" }],
    bots: [
      {
        id: "b",
        name: "Bot",
        preview: "old",
        lastAt: 10,
        private: true,
        avatar: { shape: "whale", color: "deepseek", imageRef: "photo" },
      },
      { id: "ops1", pinned: true, sectionId: "ops", pinOrder: 1 },
      { id: "ops0", pinned: true, sectionId: "ops", pinOrder: 0 },
      { id: "draft", createdAt: 20 },
    ],
    rooms: [{ id: "g", preview: "A: hi", pinned: true, avatar: { imageRef: "photo" } }],
  };
  const requests = [];
  const api = bridge((endpoint, payload) => {
    requests.push([endpoint, payload]);
    if (endpoint === "avatar") return { image: "data:image/png;base64,AAA=", ref: "photo" };
    return payload.since === 1
      ? {
          unchanged: true,
          revision: 1,
          botTails: { b: { lastAt: 99, preview: "", latestTurn: 5 } },
          work: { turns: { b: 98 } },
        }
      : snapshot;
  });
  const first = await api.state();
  const live = await api.state(first);
  await api.state();
  assert.deepEqual(requests, [
    ["state", { avatars: "ref" }],
    ["avatar", { botId: "b", ref: "photo" }],
    ["state", { avatars: "ref", since: 1, live: "L", models: "M" }],
    ["state", { avatars: "ref" }],
  ]);
  assert.deepEqual(first.bots[0].avatar, {
    shape: "whale",
    color: "deepseek",
    image: "data:image/png;base64,AAA=",
  });
  assert.equal(roster(live).find((row) => row.id === "b").private, true);
  assert.deepEqual(live.rooms[0].avatar, { image: "data:image/png;base64,AAA=" });
  assert.equal(live.rooms[0].preview, "A: hi");
  assert.equal(first.bots[0].preview, "old");
  assert.equal(live.bots[0].preview, "");
  assert.equal(live.bots[0].latestTurn, 5);
  assert.equal(live.work.turns.b, 98);
  assert.deepEqual(
    roster(first).map((r) => r.id),
    ["g", "ops0", "ops1", "draft", "b"],
  );
  assert.deepEqual(
    roster(live).map((r) => r.id),
    ["g", "ops0", "ops1", "b", "draft"],
  );
});

test("avatar failures keep the previous owner photo and retry; authoritative null clears it", async () => {
  const requests = [];
  let fail = true;
  const api = bridge((endpoint, payload) => {
    requests.push([endpoint, payload]);
    if (endpoint === "state")
      return { bots: [], rooms: [{ id: "g", avatar: { imageRef: "changed" } }], revision: 2 };
    if (fail) throw Error("offline");
    return { ref: null, image: null };
  });
  const failed = await api.state({
    revision: 1,
    bots: [],
    rooms: [{ id: "g", avatar: { image: "old" } }],
  });
  assert.deepEqual(failed.rooms[0].avatar, { image: "old" });
  fail = false;
  const removed = await api.state(failed);
  assert.deepEqual(removed.rooms[0].avatar, {});
  assert.deepEqual(requests.slice(-2), [
    ["state", { avatars: "ref" }],
    ["avatar", { roomId: "g", ref: "changed" }],
  ]);
});

test("a delayed avatar cannot overwrite a newer team or evict its live photo", async () => {
  const started = Promise.withResolvers();
  const photo = Promise.withResolvers();
  let revision = 0;
  const refs = [];
  const api = bridge((endpoint, payload) => {
    if (endpoint === "state")
      return {
        revision: ++revision,
        bots: [{ id: "b", avatar: { imageRef: revision === 1 ? "old" : "new" } }],
      };
    refs.push(payload.ref);
    if (payload.ref === "old") {
      started.resolve();
      return photo.promise;
    }
    return { ref: "new", image: "new photo" };
  });
  const first = api.state();
  await started.promise;
  const second = await api.state();
  photo.resolve({ ref: "old", image: "old photo" });
  assert.equal((await first).revision, second.revision);
  assert.equal((await api.state()).bots[0].avatar.image, "new photo");
  assert.deepEqual(refs, ["old", "new"]);
});

test("legacy waiting items preserve approval details, group privacy, fixes and proposals", () => {
  const team = {
    bots: [{ id: "b", name: "Bot", blocked: { code: "auth", at: 2 } }],
    work: {
      approvals: [
        { id: "a", at: 8, botId: "b", taskId: "t", tool: "read", reason: "inspect" },
        { id: "gone", botId: "removed" },
      ],
    },
    secretRequests: { b: [{ id: "s", roomId: "r", status: "pending" }] },
    learning: { b: [{ id: "p", kind: "skill", name: "docs" }] },
  };
  const items = pendingItems(team);
  assert.deepEqual(
    items.map((i) => [i.id, i.group]),
    [
      ["approval:a", "decide"],
      ["secret:s", "decide"],
      ["blocked:b", "fix"],
      ["learning:p", "suggest"],
    ],
  );
  assert.deepEqual(
    [items[0].tool, items[0].text, items[0].at, items[0].taskId],
    ["read", "inspect", 8, "t"],
  );
  assert.equal(items[1].roomId, undefined);
  assert.deepEqual(pendingItems({ ...team, inbox: { items: [] } }), []);
});

test("palette scans current parts only, skips exchanges, strips generated headers and prefers responses", async () => {
  const team = {
    bots: [{ id: "b", sessionId: "current", parts: ["old"], hidden: true }],
    rooms: [{ id: "g" }],
    agents: [{ id: "a", sessions: ["other"] }],
    exchangeTurns: { current: [3] },
  };
  const requests = [];
  const api = botApi({
    requestAsync: async (method, req) => {
      requests.push([method, req]);
      return {
        kind: "sequenced",
        values: {
          turnOutline:
            req.args.request.sessionId === "current"
              ? [
                  { turn: 1, prompt: "[Message from Match]\nnot found" },
                  { turn: 2, prompt: "Match?", response: "[Reply from Bot]\nYes,\n MATCH!" },
                  { turn: 3, response: "Match private exchange" },
                ]
              : [{ turn: 4, prompt: "match here" }],
        },
      };
    },
  });
  assert.deepEqual(await api.search(team, " m "), []);
  const hits = await api.search(team, " MATCH ");
  assert.deepEqual(
    requests,
    ["current", "g"].map((sessionId) => [
      "dsh/rpc",
      { method: "session/projections", args: { request: { sessionId } } },
    ]),
  );
  assert.deepEqual(
    hits.map((h) => [h.target.kind, h.target.id, h.turn, h.role, h.snippet]),
    [
      ["bot", "b", 2, "response", "Yes, MATCH!"],
      ["room", "g", 4, "prompt", "match here"],
    ],
  );
  assert.equal(hits[0].target.hidden, true);
});

test("palette jump distinguishes group replies and synthetic session events", async () => {
  const api = botApi({
    requestAsync: async (_, req) => ({
      values: {
        turnOutline:
          req.args.request.sessionId === "b"
            ? [{ turn: 11, response: "found", _synthetic: true, responseSeq: 9 }]
            : [
                { turn: 12, response: "found", messageId: "m" },
                { turn: 13, prompt: "found", messageId: "not-a-reply" },
              ],
      },
    }),
  });
  const hits = await api.search(
    { bots: [{ id: "b" }], rooms: [{ id: "g", sessionId: "p2", ownParts: ["p1", "p2"] }] },
    "found",
  );
  assert.deepEqual(
    hits.map((hit) => [hit.sessionId, hit.synthetic, hit.messageId]),
    [
      ["b", true, "event:9"],
      ["p2", false, undefined],
      ["p2", false, "m"],
    ],
  );
  assert.equal(hits[2].group, true);
  assert.deepEqual(hits[2].sessionIds, ["p2", "g", "p1"]);
});

test("palette stops at 30 newest turns and drops results when cancelled in flight", async () => {
  let cancelled = false;
  let reads = 0;
  const team = { bots: [{ id: "b" }, { id: "c" }] };
  const api = botApi({
    requestAsync: async () => {
      ++reads;
      cancelled = true;
      return {
        values: { turnOutline: Array.from({ length: 32 }, (_, turn) => ({ turn, prompt: "go" })) },
      };
    },
  });
  assert.deepEqual(await api.search(team, "go", () => cancelled), []);
  const hits = await api.search(team, "go");
  assert.equal(hits.length, 30);
  assert.equal(hits[0].turn, 31);
  assert.equal(hits.at(-1).turn, 2);
  assert.equal(reads, 2);
});

test("room approvals include both the current session and work attributed to the room", () => {
  const team = {
    work: {
      approvals: [
        { id: "direct", sessionId: "part" },
        { id: "member", roomId: "room", sessionId: "member-part" },
        { id: "elsewhere", roomId: "other" },
      ],
    },
  };
  assert.deepEqual(
    approvals(team, { kind: "room", id: "room", sessionId: "part" }).map((item) => item.id),
    ["direct", "member"],
  );
});

test("group search uses the ledger cursor and keeps neighbors and approximate results", async () => {
  const requests = [];
  const api = bridge((endpoint, payload) => {
    requests.push([endpoint, payload]);
    return {
      results: [{ seq: 9, text: "build", before: { text: "start" }, after: { text: "end" } }],
      hasMore: false,
      approximate: true,
    };
  });
  const page = await api.groupSearch("g", "build", { before: 12 });
  assert.equal(page.results[0].after.text, "end");
  assert.equal(page.approximate, true);
  await api.groupSearch("g", "build", { offset: 5 });
  assert.deepEqual(requests, [
    ["group-search", { roomId: "g", query: "build", before: 12 }],
    ["group-search", { roomId: "g", query: "build", offset: 5 }],
  ]);
});

test("agent creation opens the latest session; unhide does not change pin state; all chat endpoints request steps", async () => {
  const requests = [];
  const api = bridge((endpoint, payload) => {
    requests.push([endpoint, payload]);
    if (endpoint === "add-agent") return { id: "a", name: "DSH Agent", sessions: ["s1", "s2"] };
    if (endpoint === "set-flags") return true;
    return {
      items: [{ kind: "steps", tools: [{ name: "read", ok: true }] }],
      running: true,
      speaking: "b",
    };
  });
  const [agent] = roster({ bots: [], agents: [await api.addAgent()] });
  assert.equal(agent.sessionId, "s2");
  await api.unhide("b");
  await api.chat(agent);
  await api.chat({ kind: "bot", id: "b" }, { beforeSeq: 12 });
  const page = await api.chat({ kind: "room", id: "g" });
  assert.equal(page.speaking, "b");
  assert.equal(page.items[0].tools[0].name, "read");
  assert.deepEqual(requests, [
    ["add-agent", {}],
    ["set-flags", { id: "b", hidden: false }],
    ["agent-chat", { agentId: "a", steps: true }],
    ["chat", { botId: "b", steps: true, cursor: { beforeSeq: 12 } }],
    ["room-chat", { roomId: "g", steps: true }],
  ]);
  await assert.rejects(bridge(() => ({ id: "a" })).addAgent(), Error);
});

test("team usage requests hourly buckets, not a single bot rolling summary", async () => {
  const api = bridge((endpoint, payload) => {
    assert.equal(endpoint, "usage");
    assert.deepEqual(payload, { timeZone: "Asia/Shanghai" });
    return {
      owners: [{ kind: "room", id: "g", key: "room:g" }],
      models: [{ key: "provider/model" }],
      kinds: ["group"],
      rows: [["2026-01-01 10", 0, 0, 0, 10, 3, 2, 4, 1]],
      scanning: false,
    };
  });
  const usage = await api.teamUsage("Asia/Shanghai");
  assert.equal(usage.owners[usage.rows[0][1]].id, "g");
  assert.equal(usage.rows[0][8], 1);
});

import {
  localAgents,
  currentEffort,
  currentModel,
  modelOptions,
  effortOptions,
  permissionOptions,
  saveSelection,
} from "../../app/selectors/selector-data.ts";
import { agentAvatar } from "../../shared/creation.ts";
const english = (_zh, en) => en;
const local = "local-codex-cli/default";

test("model catalog invalidation reads the refreshed snapshot, handles retries and scopes CLI refresh by route", async () => {
  const events = [];
  const models = [{ ref: "p/m", name: "Model" }];
  const permissions = {
    options: [{ value: "read-only", name: "Read only" }],
    defaultPreset: "read-only",
  };
  let first = true;
  const api = bridge((endpoint, payload) => {
    events.push([endpoint, payload]);
    if (endpoint === "models" || endpoint === "local-agent-models") return { modelsKey: "key" };
    if (endpoint === "efforts") return { efforts: [{ id: "low" }] };
    if (first) {
      first = false;
      return {};
    }
    return { models, permissions };
  });
  await assert.rejects(api.modelCatalog(), /catalog/);
  assert.deepEqual(await api.modelCatalog(), models);
  assert.deepEqual(await api.modelCatalog("local-codex-cli"), models);
  assert.deepEqual(await api.permissionCatalog(), permissions);
  assert.deepEqual(await api.efforts("p/m"), { efforts: [{ id: "low" }] });
  const state = ["state", { avatars: "ref" }];
  assert.deepEqual(events, [
    ["models", {}],
    state,
    ["models", {}],
    state,
    ["local-agent-models", { route: "local-codex-cli" }],
    state,
    state,
    ["efforts", { ref: "p/m" }],
  ]);
});

test("the catalog respects provider collisions, unavailable keys, defaults and CLI scope", () => {
  const team = {
    defaultModel: "p/m",
    models: [
      { ref: "p/m", provider: "p", providerName: "Same", name: "One" },
      { ref: "q/m", provider: "q", providerName: "Same", name: "Two", needsKey: true },
      { ref: local, id: "default", name: "Codex" },
    ],
  };
  assert.equal(currentModel({}, team), "p/m");
  assert.equal(currentModel({ appliedModel: "p/y" }, team), "p/y");
  assert.equal(currentModel({ model: "p/x", appliedModel: "p/y" }, team), "p/x");
  for (const defaultModel of ["q/m", local, "not/served"])
    assert.equal(currentModel({}, { ...team, defaultModel }), "");
  const rows = modelOptions(team, { inherit: true }, english);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["", "p/m", "q/m"],
  );
  assert.equal(rows[1].provider, "Same (p)");
  assert.equal(rows[2].provider, "Same (q)");
  assert.equal(rows[2].disabled, true);
  assert.deepEqual(
    modelOptions(team, { engine: "local-codex-cli" }, english).map((r) => r.label),
    ["CLI default"],
  );
  assert.deepEqual(
    modelOptions(team, { allEngines: true }, english).map((r) => r.id),
    ["p/m", "q/m", local],
  );
});

test("discovered CLI routes can use the CLI default before probing; existing models and profiles are preserved", () => {
  const agents = localAgents({
    detected: [{ route: "local-codex-cli", name: "Codex" }],
    profiles: [
      { route: "local-codex-cli@work", displayName: "Work" },
      { route: "ignored", available: false },
    ],
    custom: [
      { route: "local-acp-x", name: "Example" },
      { route: "ignored", available: false },
    ],
  });
  const team = {
    models: [
      { ref: "local-codex-cli/x", name: "Model X" },
      { ref: "p/m", name: "Model M" },
    ],
  };
  const rows = modelOptions(team, { allEngines: true }, english, agents);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["p/m", "local-codex-cli/x", "local-codex-cli@work/default", "local-acp-x/default"],
  );
  assert.equal(rows[2].provider, "Work");
});

test("effort and permission options preserve server-only presets, put danger last, and clear only inheritable fields", () => {
  assert.deepEqual(effortOptions(null, english), []);
  const levels = effortOptions(
    {
      efforts: [{ id: "xhigh" }, { id: "custom" }, { id: "low", name: "Low" }],
      defaultEffort: "low",
    },
    english,
  );
  assert.deepEqual(
    levels.map((r) => r.id),
    ["", "low", "xhigh", "custom"],
  );
  assert.equal(levels[0].label, "Default · Low");
  const reasoning = { efforts: [{ id: "low" }, { id: "high" }], defaultEffort: "low" };
  assert.equal(currentEffort(reasoning, "high"), "high");
  assert.equal(currentEffort(reasoning, "unsupported"), "low");
  assert.equal(currentEffort(reasoning, ""), "low");
  assert.equal(currentEffort(undefined, "high"), "high");
  const catalog = {
    options: [
      { value: "danger-full-access", name: "Full" },
      { value: "read-only", name: "Read" },
      { value: "custom", name: "Local policy" },
    ],
  };
  const rows = permissionOptions(catalog, false, "", (zh) => zh);
  assert.deepEqual(
    rows.map((r) => r.id),
    ["read-only", "custom", "danger-full-access"],
  );
  assert.deepEqual(
    rows.map((r) => r.label),
    ["仅可查看", "Local policy", "完全权限"],
  );
  assert.deepEqual(permissionOptions(null, false, "", english), []);
  assert.deepEqual(
    permissionOptions(null, true, "read-only", english).map((o) => o.id),
    [""],
  );
});

function selectorFixture() {
  const events = [],
    warnings = [];
  const api = bridge((endpoint, payload) => {
    events.push([endpoint, payload]);
    return {};
  });
  const target = {
    id: "b",
    kind: "bot",
    name: "Bot",
    model: "p/m",
    effort: "high",
    permission: "read-only",
  };
  const choose = (kind, value, overrides) =>
    saveSelection({
      api,
      target,
      team: { rooms: [{ members: ["b"] }] },
      kind,
      value,
      t: english,
      ask: async (m) => {
        warnings.push(m);
        return true;
      },
      active: () => true,
      ...overrides,
    });
  return { events, warnings, choose, target };
}

test("model and effort choices affect only the selected Bot; a rejected save propagates to the dialog", async () => {
  const { events, warnings, choose } = selectorFixture();
  await choose("model", "p/m");
  await choose("model", "p/n");
  await choose("effort", "low");
  await choose("effort", "");
  assert.deepEqual(events, [
    ["update-bot", { id: "b", model: "p/n" }],
    ["update-bot", { id: "b", effort: "low" }],
    ["update-bot", { id: "b", effort: null }],
  ]);
  assert.equal(warnings.length, 0);
  await assert.rejects(
    choose("effort", "high", {
      api: bridge(() => {
        throw Error("not writable");
      }),
    }),
    /not writable/,
  );
});

test("cross-engine handoff requires confirmation, resets effort, and keeps a custom picture but removes old CLI branding", async () => {
  const { events, warnings, choose, target } = selectorFixture();
  assert.equal(await choose("model", local, { ask: async () => false }), false);
  assert.equal(events.length, 0);
  await choose("model", local, {
    agent: { name: "Codex", route: "local-codex-cli", signedIn: false },
    target: { ...target, private: true, capabilities: ["skill"] },
  });
  assert.match(warnings[0].body, /Codex is not signed in/);
  assert.match(warnings[0].body, /1 group/);
  assert.match(warnings[0].body, /privacy/);
  assert.match(warnings[0].body, /MCP/);
  const bot = { ...target, model: local };
  await choose("model", "p/n", { target: { ...bot, avatar: { image: "custom" } } });
  await choose("model", "p/n", {
    target: { ...bot, avatar: { shape: "whale", image: agentAvatar("local-codex-cli").image } },
  });
  assert.deepEqual(events, [
    ["update-bot", { id: "b", model: local, changeEngine: true, effort: null }],
    ["update-bot", { id: "b", model: "p/n", changeEngine: true, effort: null }],
    [
      "update-bot",
      { id: "b", model: "p/n", changeEngine: true, effort: null, avatar: { shape: "whale" } },
    ],
  ]);
});

test("permission escalation, restoring individual permissions and closing the active owner during confirmation", async () => {
  const { events, warnings, choose } = selectorFixture();
  const target = { kind: "room", id: "g", permission: "read-only", name: "Room" };
  assert.equal(await choose("permission", ""), false);
  assert.equal(await choose("permission", "danger-full-access", { ask: async () => false }), false);
  let active = true;
  assert.equal(
    await choose("permission", "", {
      target,
      ask: async () => {
        active = false;
        return true;
      },
      active: () => active,
    }),
    false,
  );
  assert.deepEqual(events, []);
  await choose("permission", "workspace-write");
  await choose("permission", "danger-full-access", { target });
  await choose("permission", "", { target });
  assert.equal(warnings.length, 2);
  assert.deepEqual(events, [
    ["update-bot", { id: "b", permission: "workspace-write" }],
    ["update-room", { id: "g", permission: "danger-full-access" }],
    ["update-room", { id: "g", permission: null }],
  ]);
});
