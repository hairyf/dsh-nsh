import { afterEach, expect, mock, test } from "bun:test";

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});
function signal<T>(value: T) {
  return Object.assign(() => value, {
    set(next: T) {
      value = next;
    },
    update(fn: (old: T) => T) {
      value = fn(value);
    },
  });
}
mock.module("nsh", () => ({
  effect: (fn: () => void) => fn(),
  untracked: (fn: () => void) => fn(),
  batch: (fn: () => void) => fn(),
  cleanup: (fn: () => void) => disposers.push(fn),
  computed: (read: () => unknown) => read,
  signal,
  linkedSignal: <T>(initial: () => T) => signal(initial()),
}));
const { createSideChat } = await import("../../tui/side-chat");

const side = {
  id: "saved",
  parentSessionId: "main",
  title: "Existing",
  origin: "side",
  startSeq: 5,
};
const state = {
  sessionId: side.id,
  queue: [],
  approvals: [],
  questions: [],
  turns: [],
  items: [
    { role: "user", id: "1", seq: 1, text: "inherited" },
    { role: "user", id: "5", seq: 5, text: "side question" },
  ],
};
function open(handle: (action: string, params: unknown) => unknown) {
  return createSideChat(
    {
      activeSessionId: () => "main",
      deviceScope: () => "local",
      runtime: () => ({ connected: true, dshPid: 1 }),
      settings: () => ({ lang: "en" }),
      async requestAsync(action, params) {
        if (action === "btw/status") return { enabled: true };
        if (action === "btw/list")
          return { sessions: [side, { ...side, id: "other", parentSessionId: "elsewhere" }] };
        return handle(action, params);
      },
    },
    () => true,
  );
}

test("cold side history waits for the snapshot, hides inherited input and continues the same thread", async () => {
  let pending = true;
  const asks: unknown[] = [];
  const chat = open((action, params) => {
    if (action === "sessions/get") {
      if (pending) {
        pending = false;
        throw Error("session/snapshot-pending");
      }
      return state;
    }
    if (action === "btw/ask") {
      asks.push(params);
      return { threadId: side.id, startSeq: 5, transcript: state };
    }
  });
  await chat.history.refresh();
  expect(chat.previous()).toEqual([side]);
  await chat.reopen(chat.previous()[0]);
  expect(chat.turns().map((turn) => turn.question)).toEqual(["side question"]);
  chat.draft.set("continue");
  await chat.submit();
  expect(asks).toEqual([{ sessionId: "main", threadId: side.id, question: "continue" }]);
  expect(chat.draft()).toBe("");
});

test("forking a blank conversation preserves the unsent draft", async () => {
  const chat = open(() => {
    throw Error("session/fork-unavailable");
  });
  await chat.history.refresh();
  chat.draft.set("still here");
  await chat.submit();
  expect(chat.draft()).toBe("still here");
  expect(chat.error()).toContain("main conversation");
});
