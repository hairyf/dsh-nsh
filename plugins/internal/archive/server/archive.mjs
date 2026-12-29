// Exact Fetch routes are authenticated by DSH and only available to owner peers.
export const name = "nsh-archive";
export const inject = ["connection", "workspaceRegistry", "sessionPersistence"];

function failure(status, code) {
  return Response.json({ error: { code } }, { status });
}

export function apply(ctx) {
  const registry = ctx.workspaceRegistry;
  const persistence = ctx.sessionPersistence;
  const supported = () => typeof registry.deleteSession === "function" && persistence.capabilities?.().delete === true;

  function route(action, method, handler) {
    const path = "/api/nsh-archive/" + action;
    ctx.effect(() => ctx.connection.fetch.register({
      path,
      methods: [method],
      requestBody: "buffered",
      async fetch(request) {
        try { return await handler(request); }
        catch (error) {
          if (error?.name === "SessionAlreadyOwnedError" || error?.name === "WorkspaceSessionReleaseTimeoutError") {
            return failure(409, "session/writer-held");
          }
          return failure(500, "session/archive-failed");
        }
      },
    }), path);
  }

  route("metadata", "GET", async () => {
    const archived = new Set(registry.archivedSessionIds);
    const created = [];
    if (archived.size > 0) {
      for (const { header } of await persistence.list()) {
        if (archived.has(header.id)) created.push([header.id, header.createdAt]);
      }
    }
    return Response.json({ created });
  });
  route("deletion", "GET", () => Response.json({ version: 1, supported: supported() }));
  route("delete", "POST", async request => {
    if (!supported()) return failure(503, "session/delete-unavailable");
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      return failure(415, "session/content-type");
    }
    const body = await request.json().catch(() => null);
    const id = body?.sessionId;
    if (typeof id !== "string" || !id || id.length > 256 || Object.keys(body).length !== 1) {
      return failure(400, "session/bad-request");
    }
    if (!registry.archivedSessionIds.includes(id)) return failure(409, "session/not-archived");
    const activity = await ctx.waterfall("workspace/session-activity", { sessionId: id }, async () => []);
    if (activity.length || request.signal.aborted) return failure(409, "session/active");
    if (!registry.archivedSessionIds.includes(id)) return failure(409, "session/not-archived");
    // The registry owns write locks, descendant cleanup and workspace accounting.
    const gone = await registry.deleteSession(id);
    if (!gone.includes(id)) return failure(409, "session/delete-mismatch");
    return Response.json({ deleted: true, sessionId: id });
  });
}
