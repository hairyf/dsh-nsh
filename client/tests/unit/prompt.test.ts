import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  caret, completeMention, draftOf, editorSelection, erase, isBigInput, mentionAtCaret, nativeEdit,
  pastedPaths, project, replaceSelection, sanitizeEditableText, sanitizePastedText,
  sourceRange, undoStack,
} from "../../tui/prompt/editor.ts";
import { historyEntries, historyStep, lastQueuedPrompt, mergeHistory, projectKey, searchHistory } from "../../tui/prompt/history.ts";
import { arrowTarget, interruptTarget, motionTarget } from "../../tui/prompt/navigation.ts";
import { vimCommand } from "../../tui/prompt/vim.ts";

test("native typing never queues a stale caret, even if a selection echo lags behind the next edit", () => {
  for (const input of ["draft only", "保留草稿👩🏾‍💻"]) {
    let draft = draftOf("");
    const commands = [];
    const cursor = editorSelection(range => { draft.selection = range; }, range => commands.push(range));
    let field = draftOf("");
    let lastReport = field.selection;
    for (const character of input) {
      field = replaceSelection(field, character);
      draft = nativeEdit(draft, field.text);
      cursor.set(draft, field.text);
      cursor.observe(draft, lastReport);
      lastReport = field.selection;
      // Mount any JS commands after the terminal has already advanced.
      if (commands.length) field.selection = commands[commands.length - 1];
    }
    cursor.observe(draft, lastReport);
    assert.deepEqual(commands, []);
    assert.deepEqual(draft, draftOf(input));
    assert.deepEqual(field, draft);
  }
});

test("explicit edits still place the caret in projected UTF-16 coordinates", () => {
  let local = caret(0);
  const commands = [];
  const cursor = editorSelection(range => { local = range; }, range => commands.push(range));
  const folded = replaceSelection(draftOf("中👋", 1), "1\n2\n3\n4\n5\n6", true);
  cursor.set(folded);
  assert.deepEqual(local, folded.selection);
  assert.deepEqual(commands, [caret(2)]);
  cursor.observe(folded, { start: 1, end: 2 });
  assert.deepEqual(local, folded.block);
  cursor.observe(folded, caret(500));
  assert.deepEqual(local, folded.block);
  const typed = nativeEdit(folded, "中▣a👋");
  cursor.set(typed, "中▣a👋");
  assert.deepEqual(commands, [caret(2)]);
  cursor.set({ ...typed, block: null });
  const sanitized = nativeEdit(draftOf(""), "\t");
  cursor.set(sanitized, "\t");
  assert.deepEqual(commands, [caret(2), typed.selection, caret(8)]);
});

test("paste removes controls and complete Windows records before considering tails", () => {
  const record = "[13;28;13;1;0;1_";
  assert.equal(sanitizeEditableText("\x1b[31m红\x1b[0m\t\r\nA\rB"), "红        \nA\nB");
  assert.equal(sanitizePastedText(`\x1b[200~\x1b${record}ravo ${record}A\x1b[201~`), "ravo A");
  assert.equal(sanitizePastedText(record), record);
  assert.equal(sanitizePastedText(`\x1b${record}x${record}y`), `x${record}y`);
});

test("a folded paste is one native character, not one character in the sent source", () => {
  const body = "1\n2\n3\n4\n5\n6";
  assert.ok(isBigInput(body));
  assert.equal(isBigInput("x".repeat(599)), false);
  assert.ok(isBigInput("x".repeat(600)));
  const pasted = replaceSelection({ ...draftOf("前replace后"), selection: { start: 1, end: 8 } }, body, true);
  assert.equal(project(pasted).text, "前▣后");
  assert.deepEqual(sourceRange(caret(2), pasted.block), caret(1 + body.length));
  assert.equal(nativeEdit(pasted, "前▣!后").text, `前${body}!后`);
  assert.equal(nativeEdit(pasted, "前后").text, "前后");
  const head = nativeEdit({ ...pasted, selection: caret(0) }, "!前▣后");
  assert.equal(head.text, `!前${body}后`);
  assert.equal(head.block.start, 2);
});

test("mention completion preserves suffix, surrounding text, quotes and directory descent", () => {
  assert.equal(mentionAtCaret("hello@world", 11), null);
  const text = "看 @foo#L2-4 然后";
  const token = mentionAtCaret(text, 6);
  assert.equal(token.query, "foo");
  assert.equal(completeMention(text, token, "my dir/file.ts", false).text, '看 @"my dir/file.ts"#L2-4  然后');
  const dir = completeMention("@foo", mentionAtCaret("@foo", 4), "foo bar", true);
  assert.equal(mentionAtCaret(dir.text, dir.selection.start).query, "foo bar/");
  assert.equal(mentionAtCaret("@foo#L3-1", 9).query, "foo#L3-1");
  assert.equal(pastedPaths(["file:///C:/my%20dir/x.ts", "file:///tmp/b"]), '@"C:/my dir/x.ts" @/tmp/b');
});

test("history is newest first, scoped, bounded and only consecutively de-duplicated", () => {
  assert.equal(projectKey("G:\\Code\\"), projectKey("g:/code"));
  assert.notEqual(projectKey("/Code"), projectKey("/code"));
  const rows = ["Same", "B", "Same", "Other", "Same"].map((text, i) => ({ text, ts: 5 - i, project: i === 1 ? "B" : "A" }));
  const history = mergeHistory(historyEntries(JSON.stringify(rows)));
  assert.deepEqual(searchHistory(history, "A", " saMe ").map((e) => e.ts), [5, 1]);
  assert.equal(mergeHistory(Array.from({ length: 250 }, (_, i) => ({ text: String(i), ts: 250 - i, project: "A" }))).length, 200);
  assert.deepEqual(historyEntries("not json"), []);
});

test("undo groups neighboring typing, separates an idle pause and an explicit paste", () => {
  const stack = undoStack();
  stack.push(draftOf(""), draftOf("a"), true, 0);
  stack.push(draftOf("a"), draftOf("ab"), true, 700);
  stack.push(draftOf("ab"), draftOf("abc"), true, 1401);
  stack.push(draftOf("abc"), draftOf("abcd"));
  assert.equal(stack.pop().text, "abc");
  assert.equal(stack.pop().text, "ab");
  assert.equal(stack.pop().text, "");
  assert.equal(stack.pop(), undefined);
  assert.equal(nativeEdit(draftOf("aa", 0), "aaa").selection.start, 1);
});

test("Vim motions and deletion stay on cluster boundaries and respect the current line", () => {
  const family = "👩🏾‍💻";
  assert.equal(vimCommand(family + "!", 0, "x").text, "!");
  assert.equal(vimCommand("a\u0301\nb", 2, "x").text, "\nb");
  assert.equal(vimCommand("foo\nbar", 1, "dd").text, "bar");
  assert.equal(vimCommand("foo\nbar", 4, "dd").text, "foo\n");
  assert.equal(vimCommand("  one two", 2, "dw").text, "   two");
  assert.deepEqual(vimCommand("  one", 5, "I"), { text: "  one", pos: 2, insert: true });
  assert.equal(vimCommand(`a\n${family}b`, 1, "j").pos, family.length + 2);
});

test("readline erase gestures respect line and folded paste boundaries", () => {
  const pasted = replaceSelection(draftOf(""), "x".repeat(600), true);
  const withTail = replaceSelection(pasted, "last word  ");
  assert.equal(erase(withTail, "word").text, pasted.text + "last ");
  assert.equal(erase(withTail, "start").text, pasted.text);
  assert.equal(erase(pasted, "word").text, pasted.text);
  assert.equal(erase(draftOf("one\ntwo\nthree", 5), "end").text, "one\nt\nthree");
});

test("history recall gives multiline editing priority without getting stuck in slash or file menus", () => {
  for (const [text, menu] of [["/model", "commands"], ["@文件", "files"]] as const) {
    const d = draftOf(text);
    assert.equal(arrowTarget(d, -1, menu, false), "menu");
    assert.equal(arrowTarget(d, -1, menu, true), "history");
    assert.equal(arrowTarget(d, 1, menu, true), "history");
    assert.equal(arrowTarget(d, 1, "history", true), "menu");
  }
  const recalled = draftOf("\n第二行\n@文件");
  assert.equal(arrowTarget(recalled, -1, "files", false), "menu");
  assert.equal(arrowTarget(recalled, -1, "files", true), "native");
  assert.equal(arrowTarget(recalled, 1, "files", true), "history");
  assert.equal(arrowTarget(draftOf(recalled.text, 0), -1, null, true), "history");
  assert.equal(arrowTarget(draftOf(recalled.text, 0), 1, null, true), "native");
  assert.equal(arrowTarget({ ...recalled, selection: { start: 0, end: 1 } }, -1, null, true), "native");
});

test("arrows cross folded runs as one row, but leave surrounding line movement native", () => {
  const body = "一\n二\n三\n四\n五\n六";
  const folded = replaceSelection(draftOf("前\n后尾\n末", 3), body, true);
  const start = 3;
  const end = 3 + body.length;
  const at = (i: number) => ({ ...folded, selection: caret(i) });
  assert.equal(arrowTarget(at(0), -1, null, false), "history");
  assert.equal(arrowTarget(at(0), 1, null, false), "native");
  assert.equal(arrowTarget(at(start), -1, null, false), "native");
  assert.equal(arrowTarget(at(start), 1, null, false), end);
  assert.equal(arrowTarget(at(end + 1), -1, null, false), start);
  assert.equal(arrowTarget(at(end), 1, null, false), "native");
  assert.equal(arrowTarget(at(end + 3), -1, null, false), "native");
  assert.equal(arrowTarget(at(end + 3), 1, null, false), "history");
  assert.equal(motionTarget(at(2), "end"), start);
  assert.equal(motionTarget(at(end + 1), "home"), end);
  assert.equal(motionTarget(at(end), "previous"), start);
  assert.equal(motionTarget(at(start), "next"), end);
});

test("readline moves across punctuation, CJK, combining characters and leading blank lines", () => {
  const first = "A.汉👩🏾‍💻e\u0301";
  const text = `\n${first}   次行\n`;
  const second = text.indexOf("次");
  assert.equal(motionTarget(draftOf(text, 0), "home"), 0);
  assert.equal(motionTarget(draftOf(text, 0), "end"), 0);
  assert.equal(motionTarget(draftOf(text, 1), "next"), second);
  assert.equal(motionTarget(draftOf(text, second), "previous"), 1);
  assert.equal(motionTarget(draftOf(text, second), "home"), 1);
  assert.equal(motionTarget(draftOf(text, second), "end"), text.length - 1);
  const selected = { ...draftOf(text), selection: { start: 1, end: second } };
  assert.equal(motionTarget(selected, "previous"), 1);
  assert.equal(motionTarget(selected, "next"), second);
});

test("Esc dismisses only the current @ token until the next edit", () => {
  const text = "请看 @旧文件 和 @新文件";
  const first = text.indexOf("@");
  const last = text.lastIndexOf("@");
  assert.equal(mentionAtCaret(text, first + 1, first), null);
  assert.equal(mentionAtCaret(text, first + 3, first), null);
  assert.equal(mentionAtCaret(text, text.length, first)?.start, last);
  assert.equal(mentionAtCaret(text, first + 3, null)?.start, first);
});

test("Alt+Up and history recall select the newest exact user copy, not engine events", () => {
  const queue = ["编辑", "编辑", "编辑 ", "编辑"].map((text, id) => ({ id, text, sourceKind: id === 3 ? "tool-jobs" : "user" }));
  assert.equal(lastQueuedPrompt(queue)?.id, 2);
  assert.equal(lastQueuedPrompt(queue, "编辑")?.id, 1);
  assert.equal(lastQueuedPrompt(queue, "不存在"), undefined);
  assert.equal(lastQueuedPrompt([]), undefined);
});

test("repeated Up at history head rechecks the live inbox; Down never withdraws", () => {
  const rows = [{ text: "排队中", ts: 1, project: "P" }];
  const copy = { text: rows[0].text, sourceKind: "user", id: "new" };
  assert.equal(historyStep(rows, [], -1, -1)?.index, 0);
  assert.equal(historyStep(rows, [copy], 0, -1)?.withdraw, copy);
  assert.equal(historyStep(rows, [{ ...copy, text: "无关消息" }], 0, -1)?.withdraw, undefined);
  assert.equal(historyStep([...rows, ...rows], [copy], 1, 1)?.withdraw, undefined);
  assert.equal(historyStep(rows, [copy], 0, 1)?.index, -1);
  assert.equal(historyStep(rows, [copy], -1, 1), null);
  assert.equal(historyStep([], [copy], -1, -1), null);
});

test("Ctrl+C copies folded selections and interrupts only without a selection", () => {
  const pasted = replaceSelection(draftOf("前后", 1), "一\n二\n三\n四\n五\n六", true);
  const selected = { ...pasted, selection: sourceRange({ start: 1, end: 2 }, pasted.block) };
  assert.equal(interruptTarget(selected, true, "c"), "copy");
  assert.equal(interruptTarget(pasted, true, "c"), "stop");
  assert.equal(interruptTarget(selected, true, "d"), "stop");
  assert.equal(interruptTarget(selected, false, "c"), "copy");
  assert.equal(selected.text.slice(selected.selection.start, selected.selection.end), "一\n二\n三\n四\n五\n六");
  assert.equal(interruptTarget(pasted, false, "c"), "clear");
  assert.equal(interruptTarget(pasted, false, "d"), "host");
  assert.equal(interruptTarget(draftOf(""), false, "c"), "host");
});
