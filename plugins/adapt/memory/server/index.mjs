import { fileURLToPath } from "node:url";
import { createUserMessage, BlockAssembler } from "@deepseek-ai/dsh-llm";
import { AuxiliaryModel } from "@deepseek-ai/dsh-auxiliary-model";
import { openStore } from "./store.mjs";
import { botBridge } from "./bot.mjs";
import { modelServices } from "./models.mjs";
import { memoryService } from "./service.mjs";

export const name = "nsh-memory";
export const inject = [
  "connection",
  "workspaceRegistry",
  "sessionQuery",
  "sessionController",
  "workspaceController",
  "llm",
  "agentDefaultModel",
  "auxiliaryModel",
];

// A pre-step message joins DSH's durable session surface. Retire only our own
// previous snapshots so a changed grant, deleted fact or disabled rule takes
// effect on the next turn, including after a restart or rewind.
async function retireRecall(session) {
  if (!session.deriveMessages().some((message) => message.source?.kind === name)) return;
  const events = await session.readEvents();
  for (const seq of session.surface.nodes.slice()) {
    const event = events[seq];
    if (event?.type !== "user/message" || event.data.source.kind !== name) continue;
    session.append(
      "user/message",
      createUserMessage({
        content: [{ type: "text", text: "(Previous memory lookup expired.)" }],
        source: { kind: "nsh-memory-expired" },
      }),
      { surfaceOp: { op: "replace", startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] },
    );
  }
}

export function apply(ctx) {
  const slot = AuxiliaryModel.bindSlot(
    ctx,
    {
      id: name,
      label: { en: "Memory analysis", zh: "记忆分析" },
      defaultModel: "auxiliary",
      defaultEffort: "inherit",
      notice: "history",
    },
    "builtin",
  );
  const store = openStore(fileURLToPath(new URL("./memory.sqlite", import.meta.url)));
  const service = memoryService(
    ctx,
    store,
    botBridge(ctx.connection),
    modelServices(ctx, slot, BlockAssembler),
  );
  ctx.effect(() => () => service.close());
  ctx.effect(() =>
    ctx.auxiliaryModel.registerPreference(name, () => ({
      model: store.policy().analysis ?? "auxiliary",
    })),
  );
  const path = "/api/nsh-memory";
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path,
        methods: ["POST"],
        requestBody: "buffered",
        async fetch(request) {
          if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
            return new Response(null, { status: 415 });
          try {
            const value = await service.request(await request.json(), request.signal);
            return Response.json({ ok: true, value });
          } catch (error) {
            const known = [
              "invalid",
              "unavailable",
              "readonly",
              "conflict",
              "duplicate",
              "busy",
              "bot",
              "length",
            ];
            return Response.json({
              ok: false,
              error: known.includes(error.message) ? error.message : "failed",
            });
          }
        },
      }),
    path,
  );
  ctx.on(
    "agent/pre-step",
    async (payload, next) => {
      const { agent, turn, step, signal } = payload;
      const analysis = await service.analysis.step(payload);
      if (analysis) return analysis;
      if (step === 1) await retireRecall(agent.session);
      const decision = await next();
      if (!decision.messages?.length || decision.kind !== "enter") return decision;
      try {
        const limit = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        const { text, messages: visible } = await service.prepare(
          agent.session,
          decision.messages,
          turn,
          limit,
        );
        if (!text) return { ...decision, messages: visible };
        return {
          ...decision,
          messages: [
            ...visible,
            createUserMessage({
              content: [{ type: "text", text }],
              source: { kind: name },
            }),
          ],
        };
      } catch {
        ctx.logger.warn("Memory lookup unavailable");
      }
      return decision;
    },
    { prepend: true },
  );
  ctx.on("session/event", (session, event) => {
    if (event.type !== "turn/end") return;
    service.analysis.ended(session.id, event.data.reason.kind);
    if (event.data.reason.kind === "completed") {
      void service
        .completed(session, event.data.turn)
        .catch(() => ctx.logger.warn("Memory analysis failed"));
    }
  });
  ctx.effect(() => {
    const run = () => void service.review().catch(() => ctx.logger.warn("Memory review failed"));
    const interval = setInterval(run, 3600000);
    run();
    return () => clearInterval(interval);
  });
}
