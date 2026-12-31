import { expect, test } from "bun:test";
import { responses } from "../../utils/notify/actions";

function setup() {
  let token = 0,
    owner = "A";
  const calls = [],
    notices = [],
    opened = [];
  const request = {
    sessionId: "s",
    clientId: "client",
    eventId: "event",
    toolName: "bash",
    reason: "private",
  };
  const chat = { sessionId: "s", approvals: [request], questions: [] };
  const store = {
    deviceScope: () => owner,
    engineReady: () => true,
    settings: () => ({ notificationsEnabled: true, lang: "en" }),
    transcript: () => chat,
    callAsync: async (method, args) => {
      calls.push([method, args]);
      return { ok: true, eventId: args.eventId };
    },
    refreshActiveTranscript() {},
  };
  const actions = responses(
    store,
    () => String(++token),
    (notice) => {
      notices.push(notice);
      return true;
    },
    (item) => opened.push(item),
    () => true,
  );
  const event = {
    kind: "approval",
    target: { owner, mode: "classic", path: ["s"] },
    requestId: "event",
    body: "Needs approval",
  };
  return {
    actions,
    calls,
    chat,
    event,
    notices,
    opened,
    switchOwner: () => {
      owner = "B";
    },
  };
}

test("native approval actions are single use and bound to the current device and client", () => {
  const { actions, calls, chat, event, switchOwner } = setup();
  const notice = actions.prepare(event);
  expect(notice.body).not.toContain("private");
  const [approve, reject] = notice.actions;
  actions.action(approve.id);
  actions.action(reject.id);
  expect(calls).toEqual([
    [
      "approvals/respond",
      { sessionId: "s", clientId: "client", eventId: "event", decision: "allowed-once" },
    ],
  ]);
  const old = actions.prepare(event);
  chat.approvals[0].clientId = "new";
  actions.action(old.actions[0].id);
  const next = actions.prepare(event);
  switchOwner();
  actions.action(next.actions[0].id);
  expect(calls).toHaveLength(1);
});

test("native answers collect each question once, excluding secrets and choice-only prompts", () => {
  const { actions, calls, chat, event, notices } = setup();
  const questions = [{ id: "one" }, { id: "two", secret: true }];
  const question = { ...event, kind: "question" };
  chat.questions = [{ sessionId: "s", clientId: "c", eventId: "event", questions }];
  expect(actions.prepare(question).actions).toEqual([]);
  questions[1] = { id: "two", hideCustomInput: true };
  expect(actions.prepare(question).actions).toEqual([]);
  questions[1] = { id: "two" };
  const first = actions.prepare(question);
  actions.action(first.actions[0].id, " A ");
  actions.action(first.actions[0].id, "repeat");
  expect(calls).toHaveLength(0);
  expect(notices[0].body).toContain("2/2");
  actions.action(notices[0].actions[0].id, "B");
  expect(calls).toEqual([
    [
      "questions/respond",
      {
        sessionId: "s",
        clientId: "c",
        eventId: "event",
        answers: [
          { id: "one", selected: [], custom: "A" },
          { id: "two", selected: [], custom: "B" },
        ],
      },
    ],
  ]);
});
