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

test('first prompt sends the restored draft selection without borrowing a same-name catalog model',()=>{
  const {store,calls}=fixture();
  store.draft.set('hello');
  store.chooseSetup({model,preset:'custom'});
  store.activateDevice('other');
  expect(store.draftSetup()).toEqual({});
  store.activateDevice(null);
  expect(store.draftSetup().model).toBe(model);
  expect(store.submit(store.draft())).toBeTruthy();
  expect(calls[0]).toMatchObject({action:'sessions/create',args:{setup:{model,preset:'custom',permission:'ask'}}});
  expect(calls.at(-1)).toMatchObject({action:'sessions/prompt',args:{sessionId:'42',text:'hello'}});
  expect(calls.some(c=>c.action==='settings/update')).toBe(false);
  store.models.set([{provider:'primary',id:'default',efforts:[]}] as never);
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
