import "./mock-conversation-cache";
import {expect, mock, test} from 'bun:test';
import type {NativeBackendLike} from '../../shared/app-store';
mock.module('nsh',()=>({
  signal<T>(value:T){return Object.assign(()=>value,{
    set(next:T){value=next;}, update(fn:(v:T)=>T){value=fn(value);},
  });},
  computed:(read:()=>unknown)=>read, effect:()=>{}, batch:(run:()=>void)=>run(), platform:{idiom:'terminal'},
  Storage:{getItem:async()=>null}, setColorScheme:()=>{},
}));
const {createDshStore}=await import('../../shared/app-store');
function fixture(){
  const calls:{action:string;args:unknown}[]=[];
  const backend={
    bootstrapJson:()=>JSON.stringify({settings:{defaultPermission:'ask',defaultModel:'primary/default'},
      runtime:{connected:true,profile:'user'},sessions:[],terminals:[],workspaces:[],
      models:[{provider:'primary',id:'default',efforts:[]}]}),
    dispatch(action:string,json:string){
      calls.push({action,args:JSON.parse(json)});
      const value=action==='sessions/create'?{id:'42',model:'default',backend:'dsh'}:
        action==='sessions/requestId'?'request':{sessionId:'42',model:'default',backend:'dsh',questions:[],approvals:[]};
      return JSON.stringify({ok:true,value});
    },
  } as NativeBackendLike;
  return {store:createDshStore(backend),calls};
}
const model={provider:'alternate',model:'default'};

test("disabling a registered provider filters both pickers and draft creation without changing saved choices", async () => {
  const { registeredProviders, providerControl } = await import("../../inject/providers");
  const { store, calls } = fixture();
  let enabled = true;
  const source = providerControl(
    store,
    "example",
    "primary",
    {
      name: "Example",
      enabled: () => enabled,
      setEnabled: (value) => {
        enabled = value;
      },
    },
    () => true,
  );
  const remove = registeredProviders.add({ id: "primary", source }, store);
  expect(store.models()).toHaveLength(1);
  const next = { provider: "primary", model: "default" };
  store.chooseSetup({ model: next });
  enabled = false;
  expect(store.models()).toEqual([]);
  expect(store.setDefaultModel("primary/default")).toBe(false);
  expect(store.submit("hello")).toBeNull();
  expect(store.draftSetup().model).toBe(next);
  expect(calls.some((call) => call.action === "settings/update")).toBe(false);
  source.sync({
    revision: 1,
    providers: [
      {
        id: "primary",
        baseURL: "https://example.invalid",
        protocol: "openai-completions",
        enabled: true,
        models: [],
      },
    ],
  });
  expect(store.models()).toHaveLength(1);
  source.sync({ revision: 2, providers: [] });
  expect(store.models()).toHaveLength(0);
  remove();
  expect(store.models()).toHaveLength(1);
});

test("draft billing waits for the new session ID and retries the same offer before sending", async () => {
  const { registeredProviders, providerControl } = await import("../../inject/providers");
  const { store, calls } = fixture();
  const writes: unknown[] = [];
  const source = providerControl(
    store,
    "example",
    "primary",
    {
      name: "Example",
      enabled: () => true,
      models: () => [
        {
          id: "default",
          name: "Model",
          capability: "chat",
          enabled: true,
          billingGroups: [
            { group: "standard", ratio: 1 },
            { group: "[trial] public", ratio: 0 },
          ],
        },
      ],
      async selectBillingGroup(value) {
        writes.push(value);
        if (writes.length === 2) throw Error("offline");
      },
    },
    () => true,
  );
  const remove = registeredProviders.add({ id: "primary", source }, store);
  try {
    const pick = { model: "default", group: "[trial] public" };
    expect(await store.selectBillingGroup({ provider: "primary", ...pick })).toBe(true);
    expect(writes).toEqual([{ sessionId: null, ...pick }]);
    store.submit("hello");
    await Bun.sleep(0);
    expect(calls.some((c) => c.action === "sessions/prompt")).toBe(false);
    expect(store.sending()).toBe(false);
    store.submit("hello");
    await Bun.sleep(0);
    expect(writes.slice(1)).toEqual([
      { sessionId: "42", ...pick },
      { sessionId: "42", ...pick },
    ]);
    expect(calls.filter((c) => c.action === "sessions/prompt")).toHaveLength(1);
  } finally {
    remove();
  }
});

test("slash commands consume only their own draft and keep failed input", () => {
  const { store, calls } = fixture();
  store.skills.set([]);
  store.selectSession("42");
  store.newDraftHere();
  store.draft.set("/new");
  store.selectSession("42");
  store.draft.set("/new");
  expect(store.sendPrompt()).toBe(true);
  expect(store.draft()).toBe("/new");
  store.selectSession("42");
  expect(store.draft()).toBe("");
  store.draft.set("/init");
  const dispatch = store.backend.dispatch;
  store.backend.dispatch = (action, json) =>
    action === "agents/instructionsList"
      ? JSON.stringify({ ok: false, error: "unreadable" })
      : dispatch(action, json);
  expect(store.sendPrompt()).toBe(false);
  expect(store.draft()).toBe("/init");
  expect(calls.some(({ action }) => action === "agents/instructionsWrite")).toBe(false);
});

test("a new draft uses only the incoming computer's workspace", () => {
  const { store, calls } = fixture();
  const snapshot = JSON.parse(store.backend.bootstrapJson());
  const dispatch = store.backend.dispatch;
  store.backend.dispatch = (action, json) => {
    if (action === "bootstrap") {
      return JSON.stringify({
        ok: true,
        value: { ...snapshot, workspaces: [{ id: "b", path: "/other" }] },
      });
    }
    if (action === "catalog/read") {
      calls.push({ action, args: JSON.parse(json) });
      return JSON.stringify({ ok: true, value: { models: snapshot.models } });
    }
    return dispatch(action, json);
  };
  store.workspaces.set([
    { id: "a", name: "A", path: "/work", execHostId: null, gitBranch: null, order: 0 },
  ]);
  store.draft.set("local draft");
  store.activateDevice("computer");
  expect(store.transcript().cwd).toBeNull();
  store.refreshBootstrap(true);
  expect(store.transcript().cwd).toBe("/other");
  expect(store.draft()).toBe("");
  store.newDraftHere();
  store.sendPrompt("hello");
  for (const action of ["catalog/read", "sessions/create"]) {
    expect(calls.find((call) => call.action === action)?.args).toMatchObject({ cwd: "/other" });
  }
  store.activateDevice(null);
  expect(store.draft()).toBe("local draft");
});

for (const [device, mode] of [
  [null, "steer"],
  ["computer", "steer"],
  ["computer", "interrupt"],
] as const) {
  test(`slow first ${mode} send remains single and reconciles a lost reply on ${device ?? "local"}`, async () => {
    const { store } = fixture();
    store.activateDevice(device);
    const reply = Promise.withResolvers<string>();
    const actions: string[] = [];
    const ok = (value: unknown) => JSON.stringify({ ok: true, value });
    let acknowledged = false;
    store.backend.dispatch = (action) => {
      expect(action).toBe("sessions/requestId");
      return ok("stable-id");
    };
    store.backend.dispatchAsync = async (action) => {
      actions.push(action);
      if (action === "sessions/create") return ok({ id: "first", backend: "dsh" });
      if (action === "sessions/prompt") return reply.promise;
      if (action === "sessions/get")
        return ok({
          ...store.transcript(),
          sessionId: "first",
          items: acknowledged ? [{ role: "user", requestId: "stable-id", text: "one" }] : [],
        });
      throw Error(action);
    };
    store.draft.set("one");
    expect(store.sendPrompt(undefined, mode)).toBeTruthy();
    await Bun.sleep(0);
    expect(store.sending()).toBe(true);
    expect(store.sendPrompt()).toBeNull();
    expect(actions).toEqual(["sessions/create", "sessions/get", "sessions/prompt"]);
    if (device) store.invalidate(true);
    acknowledged = true;
    store.refreshActiveTranscript();
    await Bun.sleep(0);
    expect(store.sending()).toBe(false);
    expect(store.draft()).toBe("");
    expect(store.transcript().items[0].text).toBe("one");
    store.draft.set("new");
    reply.resolve(ok({ sessionId: "first", items: [] }));
    await Bun.sleep(0);
    expect(store.transcript().items[0].text).toBe("one");
    expect(store.draft()).toBe("new");
    expect(actions.filter((action) => action === "sessions/prompt")).toHaveLength(1);
  });
}

test("a stale device reply cannot overwrite the next device or show its error", async () => {
  const { store } = fixture();
  const result = Promise.withResolvers<string>();
  store.backend.dispatchAsync = () => result.promise;
  const first = store.sessionCommand("sessions/cancel", { sessionId: "42" });
  const duplicate = store.sessionCommand("sessions/cancel", { sessionId: "42" });
  expect(await duplicate).toBeNull();
  store.activateDevice("other");
  result.reject(new Error("stale"));
  expect(await first).toBeNull();
  expect(store.notice()).toBeNull();
});

test("only authoritative catalog results remove cached providers from the current device", async () => {
  const { store } = fixture();
  const read = async (value: object) => {
    store.backend.dispatch = () =>
      JSON.stringify({
        ok: true,
        value: {
          models: [],
          presets: [],
          skills: [],
          errors: [],
          pending: false,
          selection: null,
          ...value,
        },
      });
    await store.readCatalog(true);
  };
  await read({ pending: true });
  expect(store.models().map(store.modelKey)).toEqual(["primary/default"]);
  await read({ errors: ["request timed out"] });
  expect(store.selectModel("primary", "default")).toBe(true);
  await read({ models: [{ provider: "live", id: "x", efforts: [] }], errors: ["partial"] });
  expect(store.models().map(store.modelKey)).toEqual(["live/x", "primary/default"]);
  await read({
    modelsKnown: true,
    models: [{ provider: "live", id: "x", efforts: [] }],
    errors: ["skill"],
  });
  expect(store.models().map(store.modelKey)).toEqual(["live/x"]);
  await read({});
  expect(store.models()).toEqual([]);
  await read({ models: [{ provider: "primary", id: "default", efforts: [] }] });
  store.activateDevice("other");
  await read({ errors: ["offline"] });
  expect(store.models()).toEqual([]);
});

test("partial provider refreshes never overwrite a saved default", () => {
  const { store } = fixture();
  const writes: string[] = [];
  let snapshot = { pending: true, errors: [] as string[] };
  store.backend.dispatch = (action) => {
    if (action !== "catalog/read") writes.push(action);
    const value = {
      ...snapshot,
      models: [{ provider: "alternate", id: "default", efforts: [] }],
      selection: model,
      presets: [],
      skills: [],
    };
    return JSON.stringify({ ok: true, value });
  };
  store.readCatalog(true);
  snapshot = { pending: false, errors: ["provider unavailable"] };
  store.readCatalog(true);
  expect(writes).toEqual([]);
  snapshot.errors = [];
  store.readCatalog(true);
  expect(writes).toEqual(["settings/update"]);
});
test('terminal reports interruption and sync errors once per failure',()=>{
  const {store}=fixture();
  store.activeSessionId.set('42');
  store.backend.dispatch=()=>JSON.stringify({ok:true,value:{...store.transcript(),sessionId:'42',turnError:'denied'}});
  store.refreshActiveTranscript();
  expect(store.notice()?.detail).toBe('denied');
  store.notice.set(null);
  store.refreshActiveTranscript();
  expect(store.notice()).toBeNull();
  store.backend.dispatch=()=>JSON.stringify({ok:false,error:'offline'});
  store.refreshActiveTranscript();
  expect(store.notice()?.detail).toBe('offline');
  store.notice.set(null);
  store.refreshActiveTranscript();
  expect(store.notice()).toBeNull();
});

test("first prompt sends the restored draft selection without borrowing a same-name catalog model", async () => {
  const { store, calls } = fixture();
  store.draft.set("hello");
  store.chooseSetup({ model, preset: "custom" });
  store.activateDevice("other");
  expect(store.draftSetup()).toEqual({});
  store.activateDevice(null);
  expect(store.draftSetup().model).toBe(model);
  expect(store.submit(store.draft())).toBeTruthy();
  expect(calls[0]).toMatchObject({
    action: "sessions/create",
    args: { setup: { model, preset: "custom", permission: "ask" } },
  });
  expect(calls.at(-1)).toMatchObject({
    action: "sessions/prompt",
    args: { sessionId: "42", text: "hello" },
  });
  expect(calls.some((c) => c.action === "settings/update")).toBe(false);
  store.backend.dispatch = () =>
    JSON.stringify({
      ok: true,
      value: {
        models: [{ provider: "primary", id: "default", efforts: [] }],
        skills: [],
        presets: [],
      },
    });
  await store.readCatalog(true);
  expect(store.models().map(store.modelKey)).toEqual(["primary/default"]);
  expect(store.currentModel()).toBeUndefined();
  expect(store.sessionProvider()).toBe('alternate');
  store.activateDevice('other');
  expect(store.sessionProvider('42')).toBeUndefined();
  store.activateDevice(null);
  expect(store.sessionProvider('42')).toBe('alternate');
});

test('unavailable choice blocks creation until the user reselects and preserves the message',()=>{
  const {store,calls}=fixture();
  store.draft.set('private');
  store.chooseSetup({model});
  store.extensions.modelAvailable=provider=>provider!=='alternate';
  expect(store.submit(store.draft())).toBeNull();
  expect(calls).toEqual([]);
  expect(store.notice()?.level).toBe('warning');
  expect(store.draft()).toBe('private');
  expect(store.draftSetup().model).toBe(model);
  store.chooseSetup({model:undefined});
  expect(store.submit(store.draft())).toBeTruthy();
  expect(calls[0]).toMatchObject({action:'sessions/create',args:{setup:{model:{provider:'primary',model:'default'}}}});
});
