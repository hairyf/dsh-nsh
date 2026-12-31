import "../../../../../client/tests/unit/mock-conversation-cache";
import { expect, mock, test } from "bun:test";

mock.module("nsh", () => ({
  signal<T>(initial: T) {
    let current = initial;
    return Object.assign(() => current, {
      set(value: T) { current = value; },
      update(change: (value: T) => T) { current = change(current); },
    });
  },
}));
const { createSessions } = await import("../../../../../client/shared/sessions");
const tick = () => Bun.sleep(0);
const workspace = { id: "remote", path: "C:/test/dsh-nsh/ssh-projects/" + "a".repeat(64) };
const session = { id: "a", backend: "dsh", workspaceId: workspace.id, cwd: "/old" };
const snapshot = (sessionId: string) => ({sessionId, backend: "dsh", questions: [], approvals: [], items: []});

function fixture() {
  let serial = 0;
  const calls: { action: string; params: Record<string, unknown> }[] = [];
  const delayed = new Map<string, ReturnType<typeof Promise.withResolvers<unknown>>>();
  function delay(action: string) {
    const gate = Promise.withResolvers<unknown>();
    delayed.set(action, gate);
    return gate;
  }
  function request(action: string, params: { sessionId: string }) {
    if (action === "sessions/requestId") return ++serial + "-req";
    if (action === "sessions/get" && params.sessionId === "local") return snapshot("local");
    throw new Error("Blocking remote dispatch: " + action);
  }
  async function requestAsync(action: string, params: { sessionId: string }) {
    calls.push({action, params});
    const gate = delayed.get(action);
    if (gate) {
      delayed.delete(action);
      return await gate.promise;
    }
    if (action === "sessions/create") return session;
    if (action === "sessions/uploadImage") return {type: "file", receiptId: "image"};
    if (action === "sessions/get" || action === "sessions/prompt") return snapshot(params.sessionId);
    throw new Error("Unexpected dispatch: " + action);
  }
  const bridge = {
    request, call: request, requestAsync, showNotice() {},
    snapshot: { sessions: [session, {id: "local", cwd: "C:/local", backend: "dsh"}], workspaces: [workspace] },
  };
  type Args = Parameters<typeof createSessions>;
  const chat = createSessions(bridge as unknown as Args[0], () => ({lang: "en"}) as ReturnType<Args[1]>,
    () => ({connected: true}) as ReturnType<Args[2]>);
  const prompts = () => calls.filter(c => c.action === "sessions/prompt").map(c => c.params);
  return { chat, delay, calls, prompts };
}

test("a reconnect keeps attachments local until ready and delivers a single prompt", async () => {
  const { chat, calls, prompts } = fixture();
  chat.selectSession("a");
  await tick();
  chat.draft.set("hello");
  chat.attachImages([{ mediaType: "image/png", size: 1, data: "AA==" }]);
  const first = Promise.withResolvers<boolean>();
  const unbind = chat.bindWorkspaceConnection(() => first.promise);
  chat.submit("hello", "queue", true);
  expect(chat.submit("hello", "queue", true)).toBeNull();
  first.resolve(false);
  await tick();
  expect(chat.sending()).toBe(false);
  expect(chat.draftImages()).toHaveLength(1);
  expect(chat.draft()).toBe("hello");
  expect(calls.some((call) => call.action === "sessions/uploadImage")).toBe(false);
  const second = Promise.withResolvers<boolean>();
  chat.bindWorkspaceConnection(() => second.promise);
  unbind();
  chat.submit("hello", "queue", true);
  expect(chat.sending()).toBe(true);
  expect(prompts()).toHaveLength(0);
  second.resolve(true);
  await tick();
  expect(prompts()).toHaveLength(1);
  expect(prompts()[0]).toMatchObject({ text: "hello", mode: "queue", sessionId: "a" });
  expect(chat.draftImages()).toHaveLength(0);
  expect(chat.draft()).toBe("");
});

test("a delayed create never switches back or sends after navigation", async () => {
  const {chat, delay, prompts} = fixture();
  const created = delay("sessions/create");
  chat.newDraft(undefined, workspace.id);
  chat.draft.set("remote");
  chat.submit("remote");
  expect(chat.sending()).toBe(true);
  chat.selectSession("local");
  chat.draft.set("local");
  created.resolve(session);
  await tick();
  expect(chat.activeSessionId()).toBe("local");
  expect(chat.draft()).toBe("local");
  chat.newDraft(undefined, workspace.id);
  expect(chat.draft()).toBe("remote");
  expect(prompts()).toHaveLength(0);
});

test("editing while creating cancels the first delivery and leaves the new draft editable", async () => {
  const {chat, delay, prompts} = fixture();
  const created = delay("sessions/create");
  chat.newDraft(undefined, workspace.id);
  chat.draft.set("one");
  chat.submit("one");
  chat.draft.set("two");
  created.resolve(session);
  await tick();
  expect(prompts()).toHaveLength(0);
  expect(chat.draft()).toBe("two");
  const sent = delay("sessions/prompt");
  chat.submit("two");
  chat.draft.set("three");
  sent.resolve(snapshot("a"));
  await tick();
  expect(chat.draft()).toBe("three");
  expect(chat.sending()).toBe(false);
});

test("late acknowledgement removes only the delivered draft after a switch", async () => {
  const {chat, delay, prompts} = fixture();
  const sent = delay("sessions/prompt");
  chat.newDraft(undefined, workspace.id);
  chat.draft.set("hi");
  chat.submit("hi");
  await tick();
  expect(prompts()).toHaveLength(1);
  chat.selectSession("local");
  chat.draft.set("keep");
  sent.resolve(snapshot("a"));
  await tick();
  expect(chat.draft()).toBe("keep");
  expect(chat.transcript().sessionId).toBe("local");
  chat.selectSession("a");
  expect(chat.draft()).toBe("");
});

test("unknown delivery retains its request id and upload receipt across navigation", async () => {
  const {chat, delay, prompts, calls} = fixture();
  const sent = delay("sessions/prompt");
  chat.selectSession("a");
  await tick();
  chat.attachImages([{mediaType:"image/png", size:1, data:"AA=="}]);
  chat.draft.set("hi");
  chat.submit("hi", "queue", true);
  await tick();
  chat.selectSession("local");
  const failedRead = delay("sessions/get");
  chat.selectSession("a");
  failedRead.reject(new Error("offline"));
  await tick();
  expect(chat.syncError()).toBe("offline");
  chat.refreshActiveTranscript();
  await tick();
  expect(chat.syncError()).toBe("");
  expect(chat.sending()).toBe(true);
  expect(chat.submit("hi", "queue", true)).toBeNull();
  sent.reject(new Error("session/outcome-unknown: timeout"));
  await tick();
  expect(chat.draft()).toBe("hi");
  chat.submit("hi", "queue", true);
  await tick();
  expect(prompts()).toHaveLength(2);
  expect(prompts()[1]).toEqual(prompts()[0]);
  expect(calls.filter(c => c.action === "sessions/uploadImage")).toHaveLength(1);
  expect(chat.draft()).toBe("");
});

test("reads are single-flight and superseded errors cannot fail the next read", async () => {
  const {chat, delay, calls} = fixture();
  const old = delay("sessions/get");
  chat.selectSession("a");
  chat.refreshActiveTranscript();
  expect(calls).toHaveLength(1);
  chat.selectSession("local");
  const next = delay("sessions/get");
  chat.selectSession("a");
  old.reject(new Error("stale"));
  await tick();
  expect(chat.syncing()).toBe(true);
  expect(chat.syncError()).toBe("");
  next.reject(new Error("offline"));
  await tick();
  expect(chat.syncError()).toBe("offline");
  chat.refreshActiveTranscript();
  await tick();
  expect(chat.syncError()).toBe("");
  expect(chat.hasTranscript()).toBe(true);
});
