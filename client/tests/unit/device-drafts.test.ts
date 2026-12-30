import "./mock-conversation-cache";
import { expect, mock, test } from "bun:test";
import type { DraftStorage } from "../../shared/conversation-drafts";
mock.module("nsh", () => ({
  signal<T>(value: T) {
    return Object.assign(() => value, {
      set(next: T) {
        value = next;
      },
      update(fn: (v: T) => T) {
        value = fn(value);
      },
    });
  },
  computed: (read: () => unknown) => read,
  effect: () => {},
  batch: (run: () => unknown) => run(),
  platform: { idiom: "terminal" },
  setColorScheme: () => {},
  Storage: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
const {createSessions} = await import('../../shared/sessions');

test('a prefilled chat keeps workspace drafts and stays local until send', () => {
  const chat = createSessions({ snapshot: { sessions: [], workspaces: [] } } as never,
    () => ({} as never), () => ({ connected: true } as never));
  chat.switchOwner('A');
  chat.newDraft('/work', 'workspace');
  chat.draft.set('unfinished message');
  chat.quotedText.set('a quote');
  chat.startTemplate('/skill-creator ');
  expect(chat.activeSessionId()).toBeNull();
  expect(chat.transcript().cwd).toBe('/work');
  expect(chat.draft()).toBe('/skill-creator ');
  expect(chat.quotedText()).toBeNull();
  chat.draft.set('/skill-creator edited');
  chat.newDraft('/work', 'workspace');
  expect(chat.draft()).toBe('unfinished message');
  expect(chat.quotedText()).toBe('a quote');
  chat.startTemplate('/skill-creator ');
  expect(chat.draft()).toBe('/skill-creator edited');
  chat.switchOwner('B');
  chat.newDraft('/work', 'workspace');
  chat.startTemplate('/skill-creator ');
  expect(chat.draft()).toBe('/skill-creator ');
});

test('returning from a template restores input from the implicit initial workspace', () => {
  const chat = createSessions({ snapshot: { sessions: [], workspaces: [{path:'/work'}] } } as never,
    () => ({} as never), () => ({ connected: true } as never));
  chat.draft.set('initial draft');
  chat.startTemplate('/skill-creator ', 'workspace');
  chat.newDraft('/work', 'workspace');
  expect(chat.draft()).toBe('initial draft');
  chat.startTemplate('/skill-creator ', 'workspace');
  chat.newDraft('/work', 'other');
  expect(chat.draft()).toBe('');
});

test('switching devices isolates drafts, quotes and model choices even with identical session ids',()=>{
  const chat = createSessions({snapshot:{sessions:[],workspaces:[]},request:()=>({...chat.transcript(),sessionId:'42'})} as never,()=>({} as never),()=>({connected:true} as never));
  chat.switchOwner('A');
  chat.selectSession('42');
  chat.draft.set('alpha');
  chat.quotedText.set('private');
  chat.chooseSetup({preset:'a'});
  chat.switchOwner('B');
  expect(chat.activeSessionId()).toBeNull();
  chat.selectSession('42');
  expect(chat.draft()).toBe('');
  expect(chat.quotedText()).toBeNull();
  expect(chat.draftSetup()).toEqual({});
  chat.draft.set('beta');
  chat.switchOwner('A');
  chat.selectSession('42');
  expect(chat.draft()).toBe('alpha');
  expect(chat.quotedText()).toBe('private');
  expect(chat.draftSetup().preset).toBe('a');
});

function memory() {
  const items = new Map<string, string>();
  const storage: DraftStorage = {
    async getItem(key) {
      return items.get(key) ?? null;
    },
    async setItem(key, value) {
      items.set(key, value);
    },
    async removeItem(key) {
      items.delete(key);
    },
  };
  return { storage, items };
}

const projects = [
  { id: "ws-a", path: "/a" },
  { id: "ws-b", path: "/b" },
];
function restart(storage: DraftStorage, owner = "user/local", workspaces = projects) {
  const notices: string[] = [];
  const mode = { fail: false, pending: false, sent: 0 };
  function request(action: string, params: Record<string, unknown> = {}) {
    const state = { sessionId: params.sessionId, backend: "dsh", questions: [], approvals: [] };
    if (action === "sessions/requestId") return "example-id";
    if (action === "sessions/create") return { id: "created", backend: "dsh" };
    if (action === "sessions/get") {
      if (mode.pending) throw Error("session/snapshot-pending");
      return state;
    }
    if (action === "sessions/prompt") {
      mode.sent++;
      if (mode.fail) throw Error("session/outcome-unknown: offline");
      return state;
    }
    throw Error(action);
  }
  const bridge = {
    request,
    call: request,
    showNotice: (_: string, detail: string) => notices.push(detail),
    snapshot: { sessions: [], workspaces },
  };
  const chat = createSessions(
    bridge as never,
    () => ({ lang: "en" }) as never,
    () => ({ connected: true }) as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { storage, owner },
  );
  return { chat, notices, mode };
}

test("a template and its workspace restore distinct drafts after restart", async () => {
  const { storage } = memory();
  const { chat } = restart(storage);
  chat.draft.set("workspace notes");
  chat.startTemplate("/skill-creator ", "ws-a");
  expect(chat.draft()).toBe("/skill-creator ");
  chat.draft.set("/skill-creator edited");
  const next = restart(storage).chat;
  next.startTemplate("/skill-creator ", "ws-a");
  await Promise.resolve();
  expect(next.draft()).toBe("/skill-creator edited");
  next.newDraft("/a", "ws-a");
  await Promise.resolve();
  expect(next.draft()).toBe("workspace notes");
});

test("unsent text, quotes and review comments survive a restart without storing attachments", async () => {
  const { storage, items } = memory();
  const { chat } = restart(storage);
  const comment = {
    kind: "code",
    path: "a.ts",
    start: 3,
    end: 4,
    text: "code",
    comment: "review",
  } as const;
  chat.draft.set("  进度\n");
  chat.draft.update((text) => text + "next  ");
  chat.quotedText.update(() => "quote");
  chat.addDraftComment(comment);
  chat.attachImages([{ mediaType: "image/png", size: 8, data: "iVBORw0KGgo=" }]);
  expect(items.size).toBe(1);
  expect([...items.values()][0]).not.toContain("iVBORw0KGgo=");
  // No switch, tick, clean shutdown or manual flush.
  const resumed = restart(storage);
  await Bun.sleep(0);
  expect(resumed.chat.draft()).toBe("  进度\nnext  ");
  expect(resumed.chat.quotedText()).toBe("quote");
  expect(resumed.chat.draftComments()).toEqual([comment]);
  expect(resumed.chat.draftImages()).toEqual([]);
  expect(resumed.mode.sent).toBe(0);
  resumed.chat.draft.set("");
  resumed.chat.quotedText.set(null);
  resumed.chat.removeDraftComment(resumed.chat.draftComments()[0]);
  expect(items.size).toBe(0);
  const cleared = restart(storage);
  await Bun.sleep(0);
  expect(cleared.chat.draft()).toBe("");
  expect(cleared.chat.draftComments()).toEqual([]);
});

test("device, profile, workspace and session scopes survive cold starts without mixing", async () => {
  const { storage } = memory();
  const { chat } = restart(storage);
  chat.draft.set("first");
  chat.newDraft("/b", "ws-b");
  chat.draft.set("second");
  chat.selectSession("ws-a");
  chat.draft.set("session");
  chat.switchOwner("user/remote");
  chat.selectSession("ws-a");
  chat.draft.set("remote");
  const local = restart(storage).chat;
  const other = restart(storage, "other/local").chat;
  const remote = restart(storage, "user/remote").chat;
  remote.selectSession("ws-a");
  other.selectSession("ws-a");
  await Bun.sleep(0);
  expect(local.draft()).toBe("first");
  expect(remote.draft()).toBe("remote");
  expect(other.draft()).toBe("");
  local.selectSession("ws-a");
  await Bun.sleep(0);
  expect(local.draft()).toBe("session");
  local.newDraft("/b");
  await Bun.sleep(0);
  expect(local.draft()).toBe("second");
  local.newDraft("/a", "ws-a");
  expect(local.draft()).toBe("first");
  const delayed = restart(storage, "user/local", []).chat;
  delayed.newDraft(undefined, "ws-b");
  await Bun.sleep(0);
  expect(delayed.draft()).toBe("second");
});

test("a first send moves the draft, a failed delivery retains it, and success clears both keys", async () => {
  const { storage, items } = memory();
  const { chat, mode } = restart(storage);
  chat.draft.set("retry me");
  mode.fail = true;
  expect(chat.submit(chat.draft())).toBeNull();
  expect(chat.activeSessionId()).toBe("created");
  await Bun.sleep(0);
  expect(items.size).toBe(1);
  const next = restart(storage);
  await Bun.sleep(0);
  expect(next.chat.draft()).toBe("");
  next.chat.selectSession("created");
  await Bun.sleep(0);
  expect(next.chat.draft()).toBe("retry me");
  expect(next.chat.submit(next.chat.draft())).toBeTruthy();
  expect(items.size).toBe(0);
  const sent = restart(storage);
  sent.chat.selectSession("created");
  await Bun.sleep(0);
  expect(sent.chat.draft()).toBe("");
});

test("a first send awaiting sync never replays or deletes a newer workspace draft", async () => {
  const { storage } = memory();
  const { chat, mode } = restart(storage);
  mode.pending = true;
  chat.draft.set("waiting");
  chat.submit(chat.draft());
  expect(chat.sending()).toBe(true);
  chat.newDraft();
  chat.draft.set("next");
  await Bun.sleep(0);
  const resumed = restart(storage);
  await Bun.sleep(0);
  expect(resumed.chat.draft()).toBe("next");
  resumed.chat.selectSession("created");
  await Bun.sleep(0);
  expect(resumed.chat.draft()).toBe("waiting");
  expect(resumed.mode.sent).toBe(0);
  expect(resumed.chat.sending()).toBe(false);
});

test("immediate success removes the workspace copy even before the move resolves", () => {
  const { storage, items } = memory();
  const { chat } = restart(storage);
  chat.draft.set("send now");
  expect(chat.submit(chat.draft())).toBeTruthy();
  expect(items.size).toBe(0);
});

test("workspace discovery and changing the selected conversation do not discard an unrelated draft", async () => {
  const { storage } = memory();
  const { chat } = restart(storage);
  chat.draft.set("workspace");
  const rows: typeof projects = [];
  const next = restart(storage, "user/local", rows).chat;
  rows.push(...projects);
  next.bindDefaultWorkspace();
  await Bun.sleep(0);
  expect(next.draft()).toBe("workspace");
  next.selectSession("session");
  next.draft.set("/new");
  next.runDraftCommand(() => {
    next.newDraft();
    return true;
  });
  expect(next.draft()).toBe("workspace");
  const result = restart(storage).chat;
  result.selectSession("session");
  await Bun.sleep(0);
  expect(result.draft()).toBe("");
  result.draft.set("/unknown");
  result.runDraftCommand(() => false);
  const failed = restart(storage).chat;
  failed.selectSession("session");
  await Bun.sleep(0);
  expect(failed.draft()).toBe("/unknown");
});

test("slow reads cannot override an edit, a manual clear or a different destination", async () => {
  for (const action of ["edit", "clear", "switch"]) {
    const { storage } = memory();
    restart(storage).chat.draft.set("old");
    const get = storage.getItem;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    storage.getItem = async (key) => {
      const prior = await get(key);
      await gate;
      return prior;
    };
    const { chat } = restart(storage);
    if (action === "switch") chat.selectSession("other");
    else chat.draft.set(action === "edit" ? "new" : "");
    release();
    await Bun.sleep(0);
    expect(chat.draft()).toBe(action === "edit" ? "new" : "");
  }
});

test("draft storage excludes credentials, secret answers and binary fields", () => {
  const { storage, items } = memory();
  const { chat } = restart(storage);
  for (const text of [
    "/config-import example",
    "token=example",
    "Bearer example",
    "data:image/png;base64,AAAA",
    "dshgo://pair?v=1&k=key&s=secret",
  ]) {
    chat.draft.set("first");
    chat.draft.set(text);
    expect(items.size).toBe(0);
    expect(chat.draft()).toBe(text);
  }
  chat.transcript.update((state) => ({
    ...state,
    questions: [{ questions: [{ secret: true }] }] as never,
  }));
  chat.draft.set("private answer");
  expect(items.size).toBe(0);
});

test("corrupt data and a full store preserve new input and avoid repeated warnings", async () => {
  const { storage } = memory();
  storage.getItem = async () => '{"text":"broken","comments":[null],"quote":null}';
  storage.setItem = async () => {
    throw Error("quota");
  };
  const { chat, notices } = restart(storage);
  await Bun.sleep(0);
  expect(chat.draft()).toBe("");
  expect(notices).toHaveLength(1);
  chat.draft.set("s");
  chat.draft.set("saved in memory");
  await Bun.sleep(0);
  expect(notices).toHaveLength(2);
  chat.selectSession("other");
  chat.newDraft();
  expect(chat.draft()).toBe("saved in memory");
});

test("an unedited template survives a failed first delivery across session switches", async () => {
  const { storage } = memory();
  const { chat, mode } = restart(storage);
  mode.fail = true;
  const prompt = "Review today's pull requests and summarize blockers.";
  chat.startTemplate(prompt, "ws-a");
  expect(chat.draft()).toBe(prompt);
  expect(chat.submit(chat.draft())).toBeNull();
  expect(chat.activeSessionId()).toBe("created");
  expect(chat.draft()).toBe(prompt);
  chat.selectSession("other");
  expect(chat.draft()).toBe("");
  chat.selectSession("created");
  expect(chat.draft()).toBe(prompt);
});

test("reusing a template after a successful send prefills again, while manual clear stays empty", async () => {
  const { storage } = memory();
  const { chat } = restart(storage);
  const prompt = "Review today's pull requests and summarize blockers.";
  chat.startTemplate(prompt, "ws-a");
  chat.draft.set(prompt + " Focus on security.");
  expect(chat.submit(chat.draft())).toBeTruthy();
  expect(chat.activeSessionId()).toBe("created");
  expect(chat.draft()).toBe("");

  // Reusing the same template in the same workspace must prefill again.
  chat.startTemplate(prompt, "ws-a");
  await Bun.sleep(0);
  expect(chat.draft()).toBe(prompt);

  // Manually clearing the template draft must remain empty when returning.
  chat.draft.set("");
  chat.newDraft("/a", "ws-a");
  chat.startTemplate(prompt, "ws-a");
  await Bun.sleep(0);
  expect(chat.draft()).toBe("");
});
