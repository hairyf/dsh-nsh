import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { check } from "./store.mjs";

async function defaultWorkspace(ctx, signal) {
  const initial = await ctx.workspaceController.initializeDefault(signal);
  if (initial?.workspace) return initial.workspace.workspaceId;
  const known = ctx.workspaceRegistry.list().find((item) => item.title === "default-workspace");
  if (known) return known.id;
  // DSH can only bootstrap a Documents workspace on first use.
  const dir = fileURLToPath(new URL("../../default-workspace/", import.meta.url));
  await mkdir(dir, { recursive: true });
  return (await ctx.workspaceRegistry.create(dir, "default-workspace")).id;
}

export function analysisSessions(ctx, store, history, lifetime) {
  const running = new Map();
  const key = (session) => "analysis:" + session;
  const bySession = (id) => [...running.values()].find((job) => job.session === id);
  function snapshot(job) {
    const { session, requestId, scope, from, to, state, done, total, skipped, reason, saved } = job;
    return { session, requestId, scope, from, to, state, done, total, skipped, reason, saved };
  }
  function progress(id, session, requestId) {
    const active = session ? bySession(session) : running.get(id);
    if (active && (!requestId || active.requestId === requestId)) return snapshot(active);
    const address = session || store.load("latest:" + id).session;
    if (!address) return null;
    const doc = store.load(key(address));
    const job = requestId && doc.job?.requestId !== requestId ? doc.results?.[requestId] : doc.job;
    if (!job) return null;
    return job.state === "running" ? { ...job, state: "failed", reason: "interrupted" } : job;
  }
  function finish(job, state, reason) {
    if (running.get(job.scope) !== job) return;
    running.delete(job.scope);
    job.state = state;
    job.reason = reason;
    if (job.admitted)
      store.update(key(job.session), (doc) => {
        doc.job = snapshot(job);
      });
  }
  // The host can enter the step before prompt() resolves. Publish once on
  // either path, keeping the previous retry target if admission is rejected.
  function publish(job) {
    if (job.admitted || lifetime.aborted) return;
    store.update(key(job.session), (doc) => {
      if (doc.job?.requestId) {
        doc.results ??= {};
        doc.results[doc.job.requestId] =
          doc.job.state === "running"
            ? { ...doc.job, state: "failed", reason: "interrupted" }
            : doc.job;
      }
      doc.job = snapshot(job);
    });
    store.update("latest:" + job.scope, (doc) => {
      doc.session = job.session;
    });
    job.admitted = true;
  }
  async function admit(job, body, signal) {
    const zh = body.language !== "en";
    const { session, target, from, to } = job;
    const controller = ctx.sessionController;
    if (!body.session) {
      const workspaceId = await defaultWorkspace(ctx, signal);
      signal.throwIfAborted();
      const created = await controller.create({ sessionId: session, workspaceId });
      check(created.sessionId === session, "conflict");
      await controller.rename({ sessionId: session, title: zh ? "分析会话" : "Memory analysis" });
    }
    lifetime.throwIfAborted();
    job.controller.signal.throwIfAborted();
    const name = target.name || (zh ? "全局记忆" : "Global memory");
    const date = (time) => new Date(time).toLocaleDateString(zh ? "zh-CN" : "en-US");
    const text =
      (zh ? "分析历史会话并提取记忆" : "Extract memories from past chats") +
      " · " +
      name +
      " · " +
      date(from) +
      " – " +
      date(to);
    const admitted = await controller.prompt(
      {
        sessionId: session,
        requestId: job.requestId,
        mode: "queue",
        content: [{ type: "text", text }],
      },
      signal,
    );
    check(admitted?.accepted, "unavailable");
    publish(job);
  }
  async function start(scope, body, signal) {
    check(!scope.readOnly, "readonly");
    const active = running.get(scope.id);
    if (active) {
      check(!body.session || body.session === active.session, "busy");
      await active.ready;
      return snapshot(active);
    }
    const { from, to } = body;
    check(Number.isSafeInteger(from) && from >= 0 && Number.isSafeInteger(to) && to >= from);
    if (body.session) {
      const old = progress(scope.id, body.session);
      check(
        old &&
          (!body.requestId || body.requestId === old.requestId) &&
          old.scope === scope.id &&
          old.from === from &&
          old.to === to,
        "conflict",
      );
    }
    const session = body.session || "memory-" + randomUUID();
    const job = {
      session,
      scope: scope.id,
      from,
      to,
      state: "running",
      done: 0,
      total: 0,
      saved: 0,
      skipped: 0,
      controller: new AbortController(),
      requestId: "memory:" + randomUUID(),
      target: scope,
    };
    running.set(scope.id, job);
    job.ready = admit(job, body, signal);
    try {
      await job.ready;
      return snapshot(job);
    } catch (error) {
      if (job.started) return snapshot(job);
      if (!lifetime.aborted) {
        finish(job, "failed", "interrupted");
        if (!body.session && ctx.workspaceRegistry.resolveBySession(session))
          await ctx.workspaceRegistry
            .archiveSession(session, { stopActivity: true })
            .catch(() => {});
      }
      throw error;
    }
  }
  async function step({ agent, messages, signal }) {
    const job = bySession(agent.session.id);
    const prompt = job && messages.find((message) => message.source?.rpcId === job.requestId);
    if (!prompt) return;
    job.started = true;
    const stop = AbortSignal.any([signal, lifetime, job.controller.signal]);
    try {
      publish(job);
      // Only the confirmed request enters this chat. Private history goes to the extractor.
      agent.session.append("user/message", prompt, { surfaceOp: "append" });
      await history(job.target, job, job.from, job.to, stop);
      stop.throwIfAborted();
      finish(job, "done");
    } catch (error) {
      const reason = ["format", "model", "bot", "conflict", "length"].includes(error.message)
        ? error.message
        : "history";
      finish(job, stop.aborted ? "cancelled" : "failed", stop.aborted ? undefined : reason);
    }
    return { kind: "enter", messages: messages.filter((m) => m !== prompt) };
  }
  function ended(session, reason) {
    const job = bySession(session);
    if (job && !job.started && reason !== "completed")
      finish(job, reason === "aborted" ? "cancelled" : "failed", "model");
  }
  function cancel(id, session, requestId) {
    const job = running.get(id);
    if (job && (!requestId || job.requestId === requestId) && (!session || job.session === session))
      job.controller.abort();
    return progress(id, session, requestId);
  }
  function close() {
    for (const job of running.values()) {
      job.controller.abort();
      finish(job, "cancelled");
    }
  }
  return { start, step, ended, cancel, progress, close };
}
