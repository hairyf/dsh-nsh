import { expect, test } from "bun:test";
import { deriveRows } from "../../app/features/chat/chat-rows.ts";
import { findMessages, revealMessage } from "../../app/features/chat/message-search.ts";

const hit = (snippet, extra = {}) => ({ sessionId: "session", snippet, ...extra });
const item = (seq, text, role = "assistant", extra = {}) => ({
  id: "msg-" + seq,
  seq,
  turn: 1,
  role,
  text,
  tools: [],
  attachments: [],
  dshUiBlocks: [],
  dshAppBlocks: [],
  ...extra,
});
const project = (items, rest = {}) =>
  deriveRows(
    {
      sessionId: "session",
      running: false,
      items,
      approvals: [],
      questions: [],
      artifacts: [],
      queue: [],
      ...rest,
    },
    { foldedReplies: "final", collapseTiming: "completion" },
  );

test("content search selects the displayed excerpt, folding width, case and whitespace", () => {
  const rows = project([
    item(1, "用户输入：\n😄    测试　ＡＢＣ，已确认", "user"),
    item(2, "测试 abc"),
    item(3, "测试 abc", "system"),
    item(4, "", "assistant", { reasoning: "测试 abc" }),
  ]);
  expect(findMessages(rows, "测试 abc", hit("…😄 测试 ＡＢＣ，已…"))).toEqual({
    keys: ["u1", "msg-2"],
    index: 0,
  });
  expect(findMessages(rows, "测试 abc", hit("测试 abc"))?.index).toBe(1);
  expect(findMessages(rows, "已删除的消息", hit("找不到了"))).toBeUndefined();
  expect(findMessages(rows, " ", hit(""))).toBeUndefined();
});

test("prefer stable IDs and role to disambiguate identical quoted prompts and replies", () => {
  const rows = project([
    item(1, "重复内容", "user", { requestId: "prompt" }),
    item(2, "重复内容", "assistant", { feedbackMessageId: "host-message" }),
    item(3, "重复内容"),
  ]);
  const find = (extra) => findMessages(rows, "重复内容", hit("重复内容", extra));
  expect(find({ role: "user" })).toEqual({ keys: ["pprompt", "msg-2", "msg-3"], index: 0 });
  expect(find({ messageId: "host-message" })?.index).toBe(1);
  expect(find({ seq: 2 })?.index).toBe(1);
  expect(find({})?.index).toBe(2);
});

test("repeated terms, split matches, and queued prompts follow the same transcript order", () => {
  const rows = project([item(1, "shell", "user"), item(2, "test shell")], {
    queue: [{ requestId: "r", sourceKind: "user", text: "pending" }],
  });
  expect(findMessages(rows, "shell shell", hit("shell"))).toEqual({
    keys: ["u1", "msg-2"],
    index: 0,
  });
  expect(findMessages(rows, "test shell", hit("test shell"))?.keys).toEqual(["msg-2"]);
  expect(findMessages(rows, "shell pending", hit("pending"))).toEqual({
    keys: ["u1", "msg-2", "pr"],
    index: 2,
  });
  expect(findMessages(rows, "shell gone", hit("also gone"))).toBeUndefined();
});

test("an intermediate reply gets its own list index without mutating the folded history", () => {
  const rows = project([item(1, "question", "user"), item(2, "中间答复"), item(3, "最终答复")], {
    turns: [{ startSeq: 1, endSeq: 4, endReason: "completed" }],
  });
  const before = structuredClone(rows);
  const matches = findMessages(rows, "答复", hit("中间答复"));
  expect(matches).toEqual({ keys: ["msg-2", "msg-3"], index: 0 });
  expect(rows.some((r) => r.key === "msg-2")).toBe(false);
  const open = revealMessage(rows, matches.keys[matches.index]);
  expect(open.map((r) => r.key)).toEqual(["u1", "tp1", "msg-2", "msg-3"]);
  expect(revealMessage(rows, "msg-3")).toBe(rows);
  expect(rows).toEqual(before);
});
