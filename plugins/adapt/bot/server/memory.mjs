// Call the same owner-only projection as the Bot UI. Never read private chat files or team entries.
export function botBridge(connection) {
  const handler = connection.createSharedFetchHandler("/api");
  async function call(endpoint, payload, signal) {
    const request = new Request("http://localhost/api/bot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint, payload }),
      signal,
    });
    const response = await handler.fetch(request, connection.browserPeer);
    if (endpoint === "state" && (!response || response.status === 404)) return null;
    const result = await response?.json();
    if (!result?.ok) throw new Error("bot");
    return result.value;
  }
  async function scopes(signal) {
    const team = await call("state", { avatars: "ref" }, signal);
    if (!team) return [];
    const scope = (item, kind) => ({
      id: kind + ":" + item.id,
      kind,
      name: item.name || item.id,
      owner: { [kind + "Id"]: item.id },
      layer: kind === "room" ? "group" : "own",
      sessions: [
        item.id,
        item.sessionId,
        ...(item.parts ?? []),
        ...(item.ownParts ?? []),
        ...Object.values(item.memberSessions ?? {}),
      ].filter(Boolean),
      workspace: team.workspaceId,
      hidden: team.memory === false,
      readOnly: !!team.readOnly,
      recall: team.prefs?.memoryAutoRecall !== false,
    });
    return [
      ...team.bots.map((bot) => scope(bot, "bot")),
      ...(team.rooms ?? []).map((room) => scope(room, "room")),
    ];
  }
  async function entries(scope, signal) {
    const view = await call("memory-view", scope.owner, signal);
    return view.entries.filter((entry) => entry.scope === scope.layer);
  }
  async function write(scope, previous, next, signal) {
    const body = {
      ...scope.owner,
      scope: scope.layer,
      topic: previous?.topic ?? null,
      text: previous?.text ?? next,
    };
    if (next && (next.length > 300 || /[\r\n]/.test(next))) throw new Error("length");
    const action = !previous ? "memory-add" : next ? "memory-edit" : "memory-forget";
    const view = await call(action, { ...body, next }, signal);
    if (!next) return;
    const normalized = next
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(?:[-*•]\s+)+/, "");
    const entry = view.entries.find(
      (item) => item.scope === scope.layer && item.topic === body.topic && item.text === normalized,
    );
    if (!entry) throw new Error("conflict");
    return entry;
  }
  async function history(scope, from, to, signal) {
    const messages = [];
    let cursor;
    do {
      signal.throwIfAborted();
      const page = await call(
        scope.kind === "room" ? "room-chat" : "chat",
        { ...scope.owner, steps: true, cursor },
        signal,
      );
      for (const item of [...page.items].reverse()) {
        if (item.time < from || item.time > to || !item.text || item.live || item.via) continue;
        if (!["user", "bot", "post", "assistant"].includes(item.kind)) continue;
        messages.push({
          session: item.sessionId || page.sessionId || scope.id,
          seq: item.seq ?? item.time,
          time: item.time,
          role: item.kind === "user" ? "user" : "assistant",
          text: item.text,
        });
      }
      if (
        !page.items.length ||
        page.items[0].time < from ||
        JSON.stringify(page.cursor) === JSON.stringify(cursor)
      )
        break;
      cursor = page.cursor;
    } while (cursor != null);
    return messages.reverse();
  }
  // DS Bot can prepend a member's private snapshot and mixed recall to its room turn.
  // Keep the native group snapshot and supply scoped search results for that turn.
  const privateSources = new Set([
    "ds-bot-own-memory",
    "ds-bot-memory-update",
    "ds-bot-memory-recall",
  ]);
  const groupMessages = (messages) =>
    messages.filter((message) => !privateSources.has(message.source?.kind));
  return { scopes, entries, write, history, groupMessages };
}
