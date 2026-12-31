import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  answerFor, beginBatch, canNavigate, changeText, commitAnswer, moveFocus, optionWindow, ownsInput,
  pasteAnswer, pasteLimit, questionAt, requestKey, respond, toggleOption,
} from "../../tui/ui/question-model.ts";

const options = ["One", "Two", "Three"].map(label => ({ label, description: null }));
const item = (id, extra = {}) => ({ id, header: "", question: "Pick", options, multiSelect: false, ...extra });
const ask = (...questions) => ({ questions, sessionId: "s", clientId: "c", eventId: "e", intent: "", planMarkdown: null });
const read = request => [questionAt(request, 0), beginBatch(request).drafts[0]];

test("masked input keeps intentional spaces and does not accept an empty answer", () => {
  const [q, draft] = read(ask(item("private", { secret: true, options: [] })));
  assert.equal(answerFor(q, changeText(q, draft, "  ", 2)), "empty");
  assert.equal(answerFor(q, pasteAnswer(q, draft, "  exact  ")).custom, "  exact  ");
});

test("single choice: focus wraps; notes attach to an option, Tab can answer independently", () => {
  const [q, start] = read(ask(item("q", { defaultSelected: ["Two"] })));
  assert.equal(start.focus, 1);
  const note = changeText(q, start, "Note", 4);
  assert.deepEqual(answerFor(q, note), { id: "q", selected: ["Two"], custom: "Note" });
  assert.deepEqual(answerFor(q, moveFocus(q, note, 1)), { id: "q", selected: ["Three"], custom: "Note" });
  const input = moveFocus(q, note, 2);
  assert.deepEqual(answerFor(q, input), { id: "q", selected: ["Two"], custom: "Note" });
  assert.equal(moveFocus(q, input, 1).focus, 0);
  const cleared = changeText(q, input, "", 0);
  assert.equal(answerFor(q, cleared), "empty");
  assert.deepEqual(answerFor(q, pasteAnswer(q, cleared, "  你好  ")), { id: "q", selected: [], custom: "你好" });
});

test("multi-select: toggles are independent, output order follows options and custom can stand alone", () => {
  const [q, start] = read(ask(item("q", { multiSelect: true, defaultSelected: ["Three"] })));
  const both = toggleOption(start, 0);
  assert.deepEqual(answerFor(q, pasteAnswer(q, both, "note")), { id: "q", selected: ["One", "Three"], custom: "note" });
  const empty = toggleOption(toggleOption(both, 2), 0);
  assert.equal(answerFor(q, empty), "empty");
  assert.deepEqual(answerFor(q, pasteAnswer(q, empty, "none")), { id: "q", selected: [], custom: "none" });
});

test("explicit decisions do not accept arbitrary text; an empty-options wizard still accepts it", () => {
  for (const request of [ask(item("q", { hideCustomInput: true })), ask(item("q", { intent: { kind: "approval" } })),
    { ...ask(item("dsh-go-schedule-authorization-1")), intent: "schedule-authorization" }]) {
    const [q, start] = read(request);
    assert.equal(q.custom, false);
    assert.equal(moveFocus(q, start, -1).focus, 2);
    assert.equal(pasteAnswer(q, start, "not allowed"), start);
    assert.deepEqual(answerFor(q, { ...start, text: "not allowed" }), { id: q.id, selected: ["One"] });
  }
  assert.equal(read(ask(item("text", { options: [], hideCustomInput: true })))[0].custom, true);
});

test("Unicode paste at the live UTF-16 selection; only plain arrows at a text edge leave", () => {
  const [q, start] = read(ask(item("text", { options: [] })));
  const typed = changeText(q, start, "🐕ab", 2);
  assert.equal(canNavigate(q, typed, -1), false);
  assert.equal(canNavigate(q, typed, 1), false);
  const result = pasteAnswer(q, { ...typed, end: 3 }, "🚀");
  assert.equal(result.text, "🐕🚀b");
  assert.equal(result.start, 4);
  assert.equal(canNavigate(q, { ...result, start: 0, end: 5 }, 1), false);
  assert.equal(canNavigate(q, { ...result, start: 0, end: 0 }, -1), true);
  assert.equal(canNavigate(q, { ...result, start: 5, end: 5 }, 1), true);
});

test("paste strips OSC and CSI, flattens control bytes and refuses rather than truncating long chunks", () => {
  const [q, start] = read(ask(item("q")));
  const pasted = pasteAnswer(q, start, "红\x1b[31m色\x1b[0m\x1b]0;标题\x07灯\n亮\t了\x85!");
  assert.equal(pasted.text, "红色灯 亮 了 !");
  assert.equal(pasted.attached, "One");
  assert.equal(pasteAnswer(q, start, "\r\n\t"), start);
  assert.equal(pasteAnswer(q, start, "🐕".repeat(pasteLimit)).text.length, 2 * pasteLimit);
  assert.equal(pasteAnswer(q, start, "🐕".repeat(pasteLimit + 1)), "too-long");
});

test("a pasted digit is plan feedback, not approval; all approve labels require an empty note", () => {
  const [q, start] = read(ask(item("plan", { intent: { kind: "plan-review", approve: "One", approveAlso: ["Two"] } })));
  const note = pasteAnswer(q, start, "1\n");
  assert.equal(note.focus, 3);
  assert.deepEqual(answerFor(q, note), { id: "plan", selected: ["Three"], custom: "1" });
  for (const focus of [0, 1]) {
    assert.equal(answerFor(q, { ...note, focus }), "feedback");
    assert.deepEqual(answerFor(q, { ...start, focus }), { id: "plan", selected: [options[focus].label] });
  }
  const [onlyApprove, first] = read({ ...ask(item("plan", { options: options.slice(0, 1) })), intent: "plan-review" });
  assert.deepEqual(answerFor(onlyApprove, moveFocus(onlyApprove, first, 1)), { id: "plan", selected: [] });
});

test("peek, backtrack, edit a previous commit and fill the last gap without losing uncommitted text", () => {
  const request = ask(item("a"), item("b"), item("c"));
  const batch = beginBatch(request);
  batch.drafts[1] = changeText(questionAt(request, 1), batch.drafts[1], "edited", 6);
  batch.index = 2;
  assert.equal(commitAnswer(batch, { id: "c", selected: ["Three"] }), undefined);
  assert.equal(batch.index, 0);
  assert.equal(commitAnswer(batch, { id: "a", selected: ["One"] }), undefined);
  assert.equal(batch.index, 1);
  batch.index = 0;
  assert.equal(commitAnswer(batch, { id: "a", selected: ["Two"] }), undefined);
  const answer = answerFor(questionAt(request, 1), batch.drafts[1]);
  assert.deepEqual(commitAnswer(batch, answer), [
    { id: "a", selected: ["Two"] }, { id: "b", selected: ["One"], custom: "edited" }, { id: "c", selected: ["Three"] },
  ]);
});

test("native secret flag survives; failed or wrong-event receipts keep the draft, retry sends real text", async () => {
  const request = ask(item("secret", { secret: true, options: [] }));
  const q = questionAt(request, 0);
  const batch = beginBatch(request);
  assert.equal(q.secret, true);
  batch.drafts[0] = pasteAnswer(q, batch.drafts[0], "测试🐕");
  for (const receipt of [null, { ok: false, eventId: "e" }, { ok: true, eventId: "other" }, { ok: true, eventId: "e" }]) {
    const answers = commitAnswer(batch, answerFor(q, batch.drafts[0]));
    const ok = await respond(request, answers, async (action, payload) => {
      assert.equal(action, "questions/respond");
      assert.deepEqual(payload, { sessionId: "s", clientId: "c", eventId: "e", answers: [{ id: "secret", selected: [], custom: "测试🐕" }] });
      return receipt;
    });
    assert.equal(ok, !!receipt?.ok && receipt.eventId === "e");
    assert.equal(batch.answers[0], undefined);
    assert.equal(batch.drafts[0].text, "测试🐕");
  }
  await respond(request, null, async (_, payload) => {
    assert.deepEqual(payload, { sessionId: "s", clientId: "c", eventId: "e", cancel: true });
    return null;
  });
});

test("hidden, folded and stale requests cannot consume an answer", () => {
  const request = ask(item("q"));
  const key = requestKey(request);
  assert.equal(ownsInput(key, "s", request, false), true);
  assert.equal(ownsInput(key, "s", request, true), false);
  assert.equal(ownsInput(key, "other", request, false), false);
  assert.equal(ownsInput(key, "s", undefined, false), false);
  assert.equal(ownsInput(key, "s", { ...request, eventId: "e2" }, false), false);
  assert.equal(ownsInput(key, "s", { ...request, clientId: "c2" }, false), false);
});

test("narrow option windows always contain the focus and charge description rows", () => {
  const heights = [2, 1, 2, 1, 2, 1];
  for (let focus = 0; focus <= heights.length; focus++) {
    for (let budget = 1; budget < 11; budget++) {
      const { start, end } = optionWindow(heights, focus, budget);
      const current = Math.min(focus, heights.length - 1);
      assert.ok(start <= current && current < end);
      assert.ok(heights.slice(start, end).reduce((n, h) => n + h, 0) <= Math.max(budget, heights[current]));
    }
  }
});
