import { expect, jest, mock, test } from "bun:test";
import type { Message, Page } from "../../shared/api";
import { chatRows } from "../../app/conversation/conversation-rows";

const saved = new Map<string, string>();
let writes = 0;
mock.module("nsh", () => ({
  computed: <T>(read: () => T) => read,
  Storage: {
    async getItem(key: string) { return saved.get(key); },
    async setItem(key: string, value: string) { saved.set(key, value); },
    async removeItem(key: string) { saved.delete(key); },
  },
  signal<T>(value: T) {
    function set(next: T) { writes++; value = next; }
    return Object.assign(() => value, { set, update: (fn: (old: T) => T) => set(fn(value)) });
  },
}));
const { newDraft } = await import("../../app/conversation/reply-draft");
const page = (...items: Message[]): Page => ({ sessionId: "s", items });
const user = (seq?: number): Message => ({ kind: "user", text: "hi", seq });
const ack = { async send() {} };

function sending(key: string, initial = page(), session = "s") {
  const draft = newDraft(key);
  draft.project(initial, session);
  draft.edit(" hi ");
  const gate = Promise.withResolvers<void>();
  const send = mock((_id: string, _body: string, _request: string) => gate.promise);
  const done = draft.send({ send }, session);
  const request = send.mock.calls[0][2];
  return { draft, gate, done, request, send };
}

test("an immediate row survives navigation and an ack without overwriting later typing", async () => {
  const initial = page(user(4));
  const { draft, gate, done, request, send } = sending("device1/chat", initial);
  await draft.send({ send }, "s");
  expect(send.mock.calls).toEqual([["s", "hi", request]]);
  expect(draft.sending()).toBe(true);
  expect(draft.project(undefined)).toBeUndefined();
  expect(newDraft("device1/chat")).toBe(draft);
  expect(newDraft("device2/chat").project(initial)).toBe(initial);
  expect(newDraft("device1/other").text()).toBe("");
  expect(draft.project({ sessionId: "other", items: [] })?.items).toHaveLength(0);
  const local = draft.project(initial)!;
  expect(local.items[1]).toMatchObject({ text: "hi", requestId: request, sessionId: "s" });
  expect(chatRows(local, zh => zh).rows.filter(row => row.kind === "user")).toHaveLength(2);
  expect(initial.items).toHaveLength(1);
  draft.edit("next");
  gate.resolve();
  await done;
  expect(draft.text()).toBe("next");
  expect(draft.project(initial)).toEqual(local);
  const echoed = page(user(4), { ...user(5), requestId: request, text: "rewritten" });
  const before = writes;
  expect(draft.project(echoed)).toBe(echoed);
  expect(draft.project(initial)).toBe(initial);
  expect(writes).toBe(before);
  await Bun.sleep(0);
  expect(JSON.parse(saved.get("device1/chat")!)).toEqual({ text: "next", quotes: [] });
});

test("a refused send rolls back only its own row, retaining the retry id and draft", async () => {
  const { draft, gate, done, request } = sending("retry");
  gate.reject(Error("not confirmed"));
  await expect(done).rejects.toThrow("not confirmed");
  expect(draft.sending()).toBe(false);
  expect(draft.project(page())?.items).toEqual([]);
  expect(draft.text()).toBe(" hi ");
  const retry = mock(async () => {});
  await draft.send({ send: retry }, "s");
  expect(retry.mock.calls).toEqual([["s", "hi", request]]);
  expect(draft.text()).toBe("");
  expect(draft.project(page(user(1)))?.items).toHaveLength(1);
});

test("refusal cannot restore an old draft over typing, including an edit back to the same text", async () => {
  const { draft, gate, done, request } = sending("edited");
  draft.edit("new draft");
  gate.reject(Error("refused"));
  await expect(done).rejects.toThrow("refused");
  expect(draft.text()).toBe("new draft");
  draft.edit(" hi ");
  await draft.send(ack, "s");
  expect(draft.project(page())?.items[0].requestId).not.toBe(request);
  draft.project(page(user(1)));
});

test("a host echo wins a race with a lost acknowledgment", async () => {
  const { draft, gate, done, request } = sending("lost");
  const echoed = page({ ...user(1), requestId: request });
  expect(draft.project(echoed)).toBe(echoed);
  gate.reject(Error("connection lost"));
  await done;
  expect(draft.text()).toBe("");
  expect(draft.project(echoed)).toBe(echoed);
});

test("legacy matching excludes history, other channels, attachments and identified echoes", async () => {
  const { draft, gate, done } = sending("history", page(user(10)));
  const older = page(user(2), user(10));
  expect(draft.project(older)?.items).toHaveLength(3);
  const stale = page(user(9));
  expect(draft.project(stale)?.items).toHaveLength(2);
  const other = page({ ...user(11), via: "im" }, { ...user(12), requestId: "another" },
    { ...user(13), images: 1 }, { ...user(14), kind: "bot" }, { ...user(15), sessionId: "other" });
  expect(draft.project(other)?.items).toHaveLength(6);
  const fresh = page(user(11));
  expect(draft.project(fresh)).toBe(fresh);
  gate.resolve();
  await done;
});

test("an identified echo is reserved before text matching, repeated reads spend each row once", async () => {
  const { draft, gate, done, request } = sending("twice", page(user(3)));
  gate.resolve();
  await done;
  for (let i = 0; i < 2; i++) {
    draft.edit("hi");
    await draft.send(ack, "s");
  }
  const next = page(user(3), user(4), { ...user(5), requestId: request });
  const last = draft.project(next)!;
  expect(last.items).toHaveLength(4);
  expect(draft.project(next)).toEqual(last);
  expect(draft.project(page(user(3), user(4), user(5)))).toEqual(page(user(3), user(4), user(5), last.items[3]));
  const final = page(...next.items, user(6));
  expect(draft.project(final)).toBe(final);
});

test("unmarked rows need an append, not a history prepend; room IDs give journal order", async () => {
  const { draft, gate, done } = sending("anonymous", { items: [user()], cursor: { part: 1 } });
  const appended = { items: [user(), user()], cursor: { part: 1 } };
  expect(draft.project({ ...appended, cursor: null }, "s")?.items).toHaveLength(3);
  expect(draft.project(appended, "s")).toBe(appended);
  gate.resolve();
  await done;
  const room = (id: string) => ({ roomId: "r", items: [{ ...user(), id, sessionId: "part" }] });
  const group = sending("room", room("12"), "r");
  expect(group.draft.project(room("11"))?.items).toHaveLength(2);
  expect(group.draft.project(room("13"))?.items).toHaveLength(1);
  group.gate.resolve();
  await group.done;
});

test("only an acknowledged overlay may expire without an echo", async () => {
  jest.useFakeTimers();
  try {
    const { draft, gate, done } = sending("expiry");
    jest.advanceTimersByTime(180_000);
    expect(draft.project(page())?.items).toHaveLength(1);
    gate.resolve();
    await done;
    expect(draft.project(page())?.items).toHaveLength(1);
    jest.advanceTimersByTime(180_000);
    expect(draft.project(page())?.items).toHaveLength(0);
  } finally {
    jest.useRealTimers();
  }
});

test("quotes restore with typing, migrate plain text once and never leak across sessions", async () => {
  saved.set("legacy", "{\"text\":\"as typed\"}");
  const first = newDraft("first", "legacy");
  const second = newDraft("second", "legacy");
  await Bun.sleep(0);
  expect(first.text()).toBe('{"text":"as typed"}');
  expect(saved.has("legacy")).toBe(false);
  first.quote("one\n  two");
  first.quote("skip");
  first.quote("last");
  first.removeQuote(1);
  first.edit("dictation");
  await Bun.sleep(0);
  saved.set("restored", saved.get("first")!);
  const draft = newDraft("restored");
  await Bun.sleep(0);
  expect(draft.text()).toBe("dictation");
  expect(draft.quotes()).toEqual([{ text: "one\n  two" }, { text: "last" }]);
  expect(second.text()).toBe("");
  expect(second.quotes()).toHaveLength(0);
  const rejected = mock(async (_id: string, _body: string, _request: string) => { throw Error("failed"); });
  await expect(draft.send({ send: rejected }, "s")).rejects.toThrow("failed");
  expect(draft.text()).toBe("dictation");
  expect(draft.quotes()).toHaveLength(2);
  const sent = mock(async () => {});
  await draft.send({ send: sent }, "s");
  expect(sent.mock.calls).toEqual([["s", "> one\n>   two\n\n> last\n\ndictation", rejected.mock.calls[0][2]]]);
  expect(draft.text()).toBe("");
  expect(draft.quotes()).toHaveLength(0);
});

test("a quote-only send must not consume new dictation or a later identical quote", async () => {
  const draft = newDraft("next-quote");
  draft.quote("  ");
  draft.quote("**same**");
  const gate = Promise.withResolvers<void>();
  const pending = draft.send({ send: () => gate.promise }, "s");
  expect(draft.project(page())?.items[0].text).toBe("> **same**");
  draft.quote("**same**");
  draft.edit("next message");
  gate.resolve();
  await pending;
  expect(draft.text()).toBe("next message");
  expect(draft.quotes()).toEqual([{ text: "**same**" }]);
});

test("new quote during delivery does not resend the old text and clear does not restore stale storage", async () => {
  saved.set("stale", JSON.stringify({ text: "old", quotes: ["old"] }));
  const draft = newDraft("stale");
  draft.quote("new");
  draft.removeQuote(0);
  await Bun.sleep(0);
  expect(draft.quotes()).toEqual([]);
  expect(draft.text()).toBe("");
  draft.edit("send once");
  draft.quote("new");
  const gate = Promise.withResolvers<void>();
  const pending = draft.send({ send: () => gate.promise }, "s");
  draft.quote("next");
  gate.resolve();
  await pending;
  expect(draft.text()).toBe("");
  expect(draft.quotes()).toEqual([{ text: "next" }]);
});

test("Attachment outbox keeps bytes in memory, retries the same request, preserves edits and reconciles a matching echo", async () => {
  const draft = newDraft("with-files");
  const file = {
    kind: "file" as const,
    name: "demo.txt",
    mediaType: "text/plain",
    size: 3,
    data: "YWJj",
  };
  draft.attachImages([file]);
  draft.project(page(user(3)));
  let request = "";
  await expect(
    draft.send(
      {
        async send(_, body, id) {
          expect(body).toBe("");
          request = id;
          throw Error("failed");
        },
      },
      "s",
    ),
  ).rejects.toThrow("failed");
  expect(draft.images()).toEqual([file]);
  const gate = Promise.withResolvers<void>();
  const sending = draft.send(
    {
      async send(_, __, id) {
        expect(id).toBe(request);
        return gate.promise;
      },
    },
    "s",
  );
  const other = { ...user(4), text: "", fileRefs: [{ name: "other.txt" }] };
  const local = draft.project(page(user(3), other))!;
  expect(local.items).toHaveLength(3);
  expect(local.items[2].fileRefs).toEqual([{ name: file.name, bytes: 3 }]);
  expect(JSON.stringify(local)).not.toContain(file.data);
  draft.edit("Next message");
  gate.resolve();
  await sending;
  const echoed = page(user(3), other, { kind: "user", seq: 5, fileRefs: [{ name: file.name }] });
  expect(draft.project(echoed)).toBe(echoed);
  expect(draft.images()).toEqual([]);
  expect(draft.text()).toBe("Next message");
  await Bun.sleep(0);
  expect(saved.get("with-files")).not.toContain(file.data);
});
