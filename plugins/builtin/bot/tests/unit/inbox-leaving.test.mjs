import test from "node:test";
import assert from "node:assert/strict";
import { inboxLeaving, inboxSections } from "../../app/sidebar/inbox-leaving.ts";

const a = { id: "a", botId: "A", group: "decide", kind: "question", at: 1 };
const b = { id: "b", roomId: "room", botId: "B", group: "decide", kind: "approval", at: 2 };

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let visible = [];
  const options = { quiet: false };
  const leaving = inboxLeaving(
    () => options.quiet,
    (rows) => (visible = rows),
  );
  t.after(leaving.dispose);
  function update(items) {
    visible = leaving.update(items);
    leaving.schedule();
  }
  return { ...leaving, update, options, rows: () => visible, tick: (ms) => t.mock.timers.tick(ms) };
}

test("polling and arming timers do not write signals synchronously or publish after disposal", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const publish = t.mock.fn();
  const leaving = inboxLeaving(() => false, publish);
  assert.deepEqual(leaving.update([a]), [a]);
  leaving.schedule();
  assert.equal(leaving.update([])[0].phase, "settled");
  leaving.schedule();
  leaving.schedule();
  assert.equal(publish.mock.callCount(), 0);
  t.mock.timers.tick(580);
  assert.equal(publish.mock.callCount(), 1);
  assert.equal(publish.mock.calls[0].arguments[0][0].phase, "exiting");
  leaving.dispose();
  leaving.update([b]); // a late poll from the previous device
  leaving.schedule();
  t.mock.timers.tick(2000);
  assert.equal(publish.mock.callCount(), 1);
});

test("settled items keep source and age order, not counts or form data, until 580 + 300 + 48 ms", (t) => {
  const { update, tick, rows } = fixture(t);
  update([{ ...a, kind: "secret", text: "private", ref: "request" }, b]);
  const before = inboxSections(rows(), "A", []);
  assert.deepEqual(before.sources, ["A", "room"]);
  update([b]);
  const view = (who = "all") => inboxSections(rows(), who, before.sources);
  const group = () => view().sections[0];
  assert.deepEqual(view().sources, before.sources);
  assert.equal(view("A").activeWho, "A");
  assert.equal(group().left, 1);
  assert.deepEqual(
    group().rows.map((r) => r.id),
    ["a", "b"],
  );
  assert.equal("text" in group().rows[0], false);
  assert.equal("ref" in group().rows[0], false);
  tick(579);
  update([b]); // polling does not reset the delay
  assert.equal(group().rows[0].phase, "settled");
  tick(1);
  assert.equal(group().rows[0].phase, "exiting");
  assert.equal(group().exiting, false);
  assert.equal(view("A").sections[0].exiting, true);
  tick(347);
  assert.equal(rows().length, 2);
  tick(1);
  assert.deepEqual(rows(), [b]);
  assert.equal(view("A").activeWho, "all");
});

test("restoring a live ID wins over stale callbacks in either phase and a later exit", (t) => {
  const { update, tick, rows } = fixture(t);
  // Exercise already queued callbacks even when cancellation cannot retract them.
  t.mock.method(globalThis, "clearTimeout", () => {});
  const fresh = { ...a, ref: "again" };
  update([a]);
  update([]);
  tick(250);
  update([fresh, a]);
  assert.deepEqual(rows(), [fresh]);
  update([]);
  tick(330);
  assert.equal(rows()[0].phase, "settled");
  tick(250);
  assert.equal(rows()[0].phase, "exiting");
  update([fresh]);
  assert.deepEqual(rows(), [fresh]);
  update([]);
  tick(348);
  assert.equal(rows()[0].phase, "settled");
  tick(232);
  assert.equal(rows()[0].phase, "exiting");
  tick(348);
  assert.deepEqual(rows(), []);
});

test("reduced motion holds 320 ms without an exit; recheck preference at the end of a normal hold", (t) => {
  const { update, tick, rows, options } = fixture(t);
  update([a, b]);
  update([b]);
  options.quiet = true;
  update([]);
  tick(319);
  assert.equal(rows().length, 2);
  tick(1);
  assert.deepEqual(
    rows().map((r) => r.id),
    ["a"],
  );
  tick(259);
  assert.equal(rows()[0].phase, "settled");
  tick(1);
  assert.deepEqual(rows(), []);
});

test("polls preserve unchanged live cards, while updates and restoration get fresh data", (t) => {
  const { update, rows } = fixture(t);
  update([a, b]);
  const updated = { ...b, text: "new" };
  update([{ ...a }, updated]);
  assert.equal(rows()[0], a);
  assert.equal(rows()[1], updated);
  update([]);
  const restored = { ...a };
  update([restored]);
  assert.equal(rows()[0], restored);
});

test("closing an inbox cancels outstanding settle and removal work independently", (t) => {
  const { update, tick, rows, dispose } = fixture(t);
  update([a, b]);
  update([b]);
  tick(580);
  update([]);
  const last = rows();
  assert.deepEqual(
    last.map((r) => r.phase),
    ["exiting", "settled"],
  );
  dispose();
  tick(2000);
  assert.equal(rows(), last);
});
