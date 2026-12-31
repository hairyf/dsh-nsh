import { expect, open, test, type App } from "nsh/test";

const fixture = "../fixtures/bot.fixture.tsx";
const desktop = { platform: "windows", width: 1320, height: 1020, reducedMotion: true } as const;
const add = "id:bot-task-note-job",
  input = "id:bot-task-input-job",
  send = "id:bot-task-send-job",
  cancel = "id:bot-task-cancel-job",
  history = "id:bot-task-history";
async function board(app: App) {
  await app.waitFor("text:Group");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  await app.press("id:bot-details");
  await app.waitFor("text:Task board");
}

test("Group tasks: Host order, member urgency, history, settings and re-entry", async () => {
  const app = await open(fixture, desktop);
  await board(app);
  expect(app.texts("id:bot-task-count")).toEqual(["2"]);
  expect(app.shows("text:Blocked · Review figures")).toBe(true);
  expect(app.shows("text:+1")).toBe(true);
  expect(app.layout("id:bot-task-draft")!.y < app.layout("id:bot-task-job")!.y).toBe(true);
  expect(app.shows("text:Stopped by the user")).toBe(true);
  expect(app.shows("text:Awaiting figures")).toBe(true);
  expect(app.shows("text:Sources ready")).toBe(false);
  await app.press(history);
  await app.waitFor("text:Sources ready");
  expect(app.shows("text:Superseded")).toBe(true);
  expect(app.layout("id:bot-task-old")!.y < app.layout("id:bot-task-earlier")!.y).toBe(true);
  expect(app.shows("id:bot-task-note-old")).toBe(false);
  await app.press(history);
  await app.waitFor("text:Sources ready", { state: "gone" });
  await app.press(cancel);
  await app.press(history);
  await app.press("id:bot-edit-settings");
  await app.waitFor("id:bot-task-board", { state: "gone" });
  await app.press("id:bot-detail-back");
  await app.waitFor("text:History (2)");
  expect(app.texts(cancel)).toEqual(["Cancel"]);
  await app.press(add);
  await app.press("id:bot-close-details");
  await app.press("id:bot-details");
  await app.waitFor(add);
  expect(app.shows(input)).toBe(false);
});

test("Group tasks: Escape drafts, retry a rejected note through /api/bot and refresh the Host ledger", async () => {
  const app = await open(fixture, { ...desktop, width: 510, colorScheme: "dark" });
  await board(app);
  await app.press(add);
  expect(app.accessibility(send)?.disabled).toBe(true);
  expect(app.layout(input)!.clipped).toBe(false);
  expect(app.layout(send)!.clipped).toBe(false);
  await app.type(input, "  more detail  ");
  await app.compose(input, "ni");
  await app.keyboard.press("escape");
  expect(app.shows(input)).toBe(true);
  await app.compose(input, "");
  await app.keyboard.press("escape");
  await app.waitFor(input, { state: "gone" });
  await app.press(add);
  expect(app.value(input)).toBe("  more detail  ");
  await app.press(send);
  await app.waitFor("text:1:error:DS Bot:Note refused");
  expect(app.value(input)).toBe("  more detail  ");
  await app.submit(input);
  await app.waitFor("text:Note: more detail");
  expect(app.shows("text:Note: old")).toBe(false);
  expect(app.shows(input)).toBe(false);
  await app.press(add);
  expect(app.value(input)).toBe("");
  await app.type(input, "draft");
  await app.keyboard.press("escape");
  await app.waitFor(input, { state: "gone" });
  await app.waitFor(add);
  await app.keyboard.press("escape");
  await app.waitFor("id:bot-detail-pane", { state: "gone" });
});

test("Group tasks: touch cancellation expires in 3s and moves the task to history on confirmation", async () => {
  const app = await open(fixture, {
    ...desktop,
    width: 320,
    platform: "android",
    clock: { time: 1800000000000 },
    colorScheme: "dark",
  });
  await board(app);
  await app.press(cancel);
  await app.waitFor("text:Cancel task");
  expect(app.shows("text:· 50s")).toBe(true);
  expect(app.layout(cancel)!.clipped).toBe(false);
  expect(app.layout(add)!.clipped).toBe(false);
  await app.clock!.fastForward(3100);
  expect(app.texts(cancel)).toEqual(["Cancel"]);
  await app.press(cancel);
  await app.press(cancel);
  await app.waitFor("text:History (3)");
  expect(app.shows("text:Awaiting review · Draft report")).toBe(true);
  expect(app.shows(cancel)).toBe(false);
  await app.press(history);
  await app.waitFor("id:bot-task-job >> text:Cancelled");
  expect(app.shows("text:Awaiting figures")).toBe(false);
  expect(app.shows(add)).toBe(false);
});

test("Group tasks: live permission changes disable edits but keep history readable", async () => {
  const app = await open(fixture, {
    ...desktop,
    platform: "ios",
    width: 390,
    clock: { time: 1800000000000 },
    colorScheme: "light",
  });
  await board(app);
  await app.press(add);
  await app.type(input, "draft");
  expect(app.accessibility(send)?.disabled).toBe(false);
  await app.keyboard.press("mod+shift+r");
  await app.clock!.fastForward(5100);
  await app.waitFor("text:Add a notice in group settings", { state: "gone" });
  for (const control of [add, cancel, send, input])
    expect(app.accessibility(control)?.disabled).toBe(true);
  await app.press(history);
  await app.waitFor("text:Sources ready");
});

test("Group tasks: no ledger clears open and past rows and the idle member summary", async () => {
  const app = await open(fixture, { ...desktop, clock: { time: 1800000000000 } });
  await board(app);
  await app.press(history);
  await app.keyboard.press("mod+shift+e");
  await app.clock!.fastForward(5100);
  await app.waitFor("text:No task is running in this group.");
  for (const id of [history, add, "id:bot-task-count", "id:bot-task-old", "id:bot-member-task-a"])
    expect(app.shows(id)).toBe(false);
});
