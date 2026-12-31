import { expect, test } from "bun:test";
import { apply } from "./archive.mjs";

function host(options = {}) {
  const deleted = [];
  const registry = {
    archivedSessionIds: ["archived"],
    async deleteSession(id) {
      deleted.push(id);
      if (options.locked) throw Object.assign(Error("private path"), { name: "SessionAlreadyOwnedError" });
      registry.archivedSessionIds = registry.archivedSessionIds.filter(value => value !== id);
      return [id];
    },
  };
  const routes = new Map();
  apply({
    workspaceRegistry: registry,
    sessionPersistence: {
      capabilities: () => ({ delete: !options.unsupported }),
      list: () => ["archived", "other"].map(id => ({ header: { id, createdAt: 123, cwd: "private" } })),
    },
    effect: fn => fn(),
    connection: { fetch: { register: route => routes.set(route.path, route) } },
    async waterfall() {
      if (options.restore) registry.archivedSessionIds = [];
      return options.active ? [{ kind: "turn" }] : [];
    },
  });
  async function call(action, body) {
    const route = routes.get("/api/nsh-archive/" + action);
    const method = body ? "POST" : "GET";
    expect(route.methods).toEqual([method]);
    return route.fetch(new Request("http://localhost" + route.path, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
  }
  return { call, deleted };
}

test("archive publishes dates only for archived chats and delegates one confirmed deletion to the registry", async () => {
  const { call, deleted } = host();
  expect(await (await call("deletion")).json()).toEqual({ version: 1, supported: true });
  expect(await (await call("metadata")).json()).toEqual({ created: [["archived", 123]] });
  expect((await call("delete", { sessionId: "other" })).status).toBe(409);
  expect((await call("delete", { sessionId: "archived", path: "/user" })).status).toBe(400);
  expect(await (await call("delete", { sessionId: "archived" })).json()).toEqual({ deleted: true, sessionId: "archived" });
  expect((await call("delete", { sessionId: "archived" })).status).toBe(409);
  expect(deleted).toEqual(["archived"]);
});

test("archive refuses active, restored or unsupported chats and reports writer contention without private errors", async () => {
  for (const options of [{ active: true }, { restore: true }, { unsupported: true }]) {
    const { call, deleted } = host(options);
    expect((await call("delete", { sessionId: "archived" })).ok).toBeFalse();
    expect(deleted).toEqual([]);
  }
  const response = await host({ locked: true }).call("delete", { sessionId: "archived" });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: { code: "session/writer-held" } });
});
