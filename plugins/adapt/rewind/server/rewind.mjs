// Only the DSH session writer can change the active model context.
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { watchFiles } from "./rewind-files.mjs";

export const name = "nsh-rewind";
export const inject = ["connection", "agents", "sessionController", "workingDirectory"];

const success = (value) => Response.json({ ok: true, value });
const failure = (status, code) => Response.json({ ok: false, error: { code } }, { status });
const validSeq = (seq) => Number.isSafeInteger(seq) && seq >= 0;

async function stopTurn(agent) {
  agent.cancel({ kind: "user" }, { keepInbox: true });
  let timer;
  try {
    await Promise.race([
      agent.whenIdle(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function apply(ctx) {
  const committing = new Set();
  watchFiles(ctx, { home: process.env.DSH_HOME, isCommitting: (id) => committing.has(id) });

  async function handle(request, commit) {
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      return failure(415, "bad-request");
    }
    const { sessionId, seq, headSeq } = (await request.json().catch(() => null)) ?? {};
    if (
      typeof sessionId !== "string" ||
      !sessionId ||
      !validSeq(seq) ||
      (commit && !validSeq(headSeq))
    ) {
      return failure(400, "bad-request");
    }
    let agent = ctx.agents.get(sessionId);
    if (!agent && !commit) {
      const result = await ctx.sessionController.resolveAgent(sessionId);
      if (result.error?.code === "session/not-found") return failure(404, "session-not-found");
      if (result.error?.code === "session/agent-busy") return failure(404, "target-missing");
      if (result.error?.code === "session/writer-held") return failure(409, "writer-held");
      if (result.error) throw result.error;
      agent = result.agent;
    }
    if (!agent) return failure(404, "session-not-found");
    const session = agent.session;
    if (
      session.header.origin === "subagent" ||
      session.header.delegationDepth > 0 ||
      seq >= session.seq
    ) {
      return failure(404, "target-missing");
    }
    const [event] = await session.readEvents(seq, seq + 1);
    // A stale preview must never interrupt a running turn.
    if (commit && committing.has(sessionId)) return failure(409, "commit-in-flight");
    if (ctx.agents.get(sessionId) !== agent || (commit && session.seq - 1 !== headSeq)) {
      return failure(409, "head-changed");
    }
    if (
      event?.type !== "user/message" ||
      event.data.source.kind !== "user" ||
      !session.surface.nodes.includes(seq)
    ) {
      return failure(404, "target-missing");
    }
    if (!commit) {
      const cwd = ctx.workingDirectory.get(session) ?? session.header.cwd;
      const { id: messageId, content } = event.data;
      const text = content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("");
      const attachments = content.filter((block) => block.type !== "text");
      return success({ headSeq: session.seq - 1, withdraw: { text, attachments }, cwd, messageId });
    }

    // Cancellation may append tool results, so determine the final span after idle.
    committing.add(sessionId);
    try {
      if (request.signal.aborted) return failure(409, "aborted");
      if (agent.status !== "idle") await stopTurn(agent);
      if (agent.status !== "idle" || request.signal.aborted) return failure(409, "turn-running");
      const surface = session.surface.nodes;
      const index = surface.indexOf(seq);
      if (index < 0 || ctx.agents.get(sessionId) !== agent) return failure(409, "head-changed");
      const marker = createUserMessage({
        source: { kind: "dsh-rewind" },
        content: [{ type: "text", text: "(empty message)" }],
      });
      session.append("user/message", marker, {
        surfaceOp: { op: "replace", startSeq: seq, endSeq: surface.at(-1) },
        sourceEventSeqs: surface.slice(index),
      });
      const pendingSteps = [...agent.inbox.nextStep];
      for (const pending of pendingSteps) agent.inbox.remove(pending.id);
      return success({ conversation: { rewound: true } });
    } finally {
      committing.delete(sessionId);
    }
  }

  for (const route of ["health", "preview", "commit"]) {
    const path = "/api/nsh-rewind/" + route;
    ctx.effect(
      () =>
        ctx.connection.fetch.register({
          path,
          methods: [route === "health" ? "GET" : "POST"],
          requestBody: "buffered",
          async fetch(request) {
            try {
              if (route === "health") return success({ contract: 1 });
              return await handle(request, route === "commit");
            } catch (error) {
              ctx.logger.warn(error);
              return failure(500, "internal");
            }
          },
        }),
      path,
    );
  }
}
