import "./mock-conversation-cache";
import { expect, mock, test } from 'bun:test';
import { isPluginInstalled } from "../../inject/activation";
mock.module('nsh', () => ({
  signal<T>(value:T) { return Object.assign(()=>value, {set(next:T){value=next;}, update(fn:(v:T)=>T){value=fn(value);}}); },
  computed: (fn:()=>unknown)=>fn, effect: (fn:()=>void)=>fn(), batch: (fn:()=>void)=>fn(),
  platform:{desktop:true}, Storage:{getItem:async()=>null}, setColorScheme() {},
}));
const {createDshStore} = await import('../../shared/app-store');
mock.restore();

const name='sample-mode';
const timeout='pluginManager/setBundleEnabled: timed out waiting for the Host';
function fixture(){
  const status={profile:'first',connected:true,dshPid:11};
  const host={enabled:true, installed:true, apply:true, error:timeout, reads:0, writes:0, readError:false, hold:undefined as Promise<void>|undefined};
  const store=createDshStore({
    bootstrapJson:()=>JSON.stringify({runtime:status,settings:{lang:'en',colorScheme:'system'},workspaces:[],models:[],sessions:[],terminals:[],skills:[]}),
    startRuntime:()=>JSON.stringify({status,busy:false}),dispatch:(action:string)=>JSON.stringify(action==='catalog/read'?{ok:false,error:'catalog offline'}:{ok:true,value:[]}),
    async dispatchAsync(action:string,raw:string){
      if (action === "catalog/read") return JSON.stringify({ ok: false, error: "catalog offline" });
      if(action==='plugins/toggleBundle'||action==='plugins/toggle'){
        host.writes++;
        if(host.apply)host.enabled=JSON.parse(raw).enabled;
        if(host.error)return JSON.stringify({ok:false,error:host.error});
        return JSON.stringify({ok:true,value:{application:'applied'}});
      }
      if(action==='plugins/bundles'||action==='plugins/list'){
        host.reads++; await host.hold;
        if(host.readError)return JSON.stringify({ok:false,error:'Host unavailable'});
        return JSON.stringify({ok:true,value:[action==='plugins/bundles' ? {name,enabled:host.enabled,installed:host.installed,availability:host.installed?'profile':'installation'} : {entryId:'entry',moduleName:name,enabled:host.enabled}]});
      }
      throw Error(action);
    },
  } as never);
  const m=store.management;
  const toggle=(enabled:boolean)=>m.pluginChange('plugins/toggleBundle',{name,enabled});
  return {store,host,m,toggle,available:()=>isPluginInstalled(store,name)};
}

test('startup discovery, timed-out disable, then re-enable use authoritative snapshots without replay',async()=>{
  const {store,m,host,toggle,available}=fixture();
  const stop=store.startRuntime(true);
  try {
    m.observe(store,()=>store.runtime().connected?'plugins':null);
    await Bun.sleep(0);
    expect(available()).toBe(true);
    expect(await toggle(false)).toBe(true);
    expect(available()).toBe(false);
    expect(store.notice()).toBeNull();
    host.error='';
    expect(await toggle(true)).toBe(true);
    expect(available()).toBe(true);
    expect(host.writes).toBe(2);
  } finally {stop();}
});

test('connected startup can toggle an installation-supplied bundle without a profile dependency',async()=>{
  const {store,host,toggle}=fixture();
  store.starting.set(true);
  host.installed=false;
  expect(await toggle(false)).toBe(true);
  expect(store.notice()).toBeNull();
});

test("catalog errors stay in the selector and do not create a second notice", async () => {
  const {store}=fixture();
  await store.readCatalog(true);
  expect(store.catalogErrors()).toEqual(['catalog offline']);
  expect(store.notice()).toBeNull();
});

test('reconciliation holds the busy lock; a mismatched snapshot is not success',async()=>{
  const {store,host,m,toggle}=fixture();
  host.apply=false;
  let release!:()=>void;
  host.hold=new Promise<void>(resolve=>release=resolve);
  const change=toggle(false);
  await Bun.sleep(0);
  expect(m.busy(name)).toBe(true);
  expect(await toggle(false)).toBe(false);
  release();
  expect(await change).toBe(false);
  expect(host.writes).toBe(1);
  expect(store.notice()?.level).toBe('warning');
});

test('failed read after timeout never confirms disable from empty lists',async()=>{
  const {store,host,toggle}=fixture();
  host.readError=true;
  expect(await toggle(false)).toBe(false);
  expect(host.reads).toBe(2);
  expect(store.notice()?.level).toBe('warning');
});

test('entry toggle reconciles by entryId; host refusal remains an error',async()=>{
  const {store,host,m,toggle}=fixture();
  host.error='pluginManager/setPluginEnabled: timed out waiting for the Host';
  expect(await m.pluginChange('plugins/toggle',{id:'entry',enabled:false},name)).toBe(true);
  host.apply=false; host.error='access denied';
  expect(await toggle(true)).toBe(false);
  expect(store.notice()?.detail).toBe('access denied');
  expect(host.reads).toBe(2);
});

test('old device timeout does not refresh or show an error on the new device',async()=>{
  const {host,m,toggle,store}=fixture();
  const change=toggle(false);
  m.resetDevice();
  expect(await change).toBe(false);
  expect(host.reads).toBe(0);
  expect(store.notice()).toBeNull();
});

for(const event of ['disconnect','switch','restart']) test(`${event} during reconciliation drops late state and notices`,async()=>{
  const {store,m,host,toggle}=fixture();
  let release!:()=>void;
  host.hold=new Promise<void>(resolve=>release=resolve);
  const change=toggle(false);
  await Bun.sleep(0);
  expect(host.reads).toBe(2);
  if(event==='switch')m.resetDevice();
  else store.runtime.set({...store.runtime(),...(event==='restart'?{dshPid:22}:{connected:false})});
  release();
  expect(await change).toBe(false);
  expect(m.bundles()).toEqual([]);
  expect(store.notice()).toBeNull();
});

test('unresponsive read releases the lock promptly and cannot publish a late reply',async()=>{
  const {store,m,host,toggle}=fixture();
  let release!:()=>void;
  host.hold=new Promise<void>(resolve=>release=resolve);
  expect(await toggle(false)).toBe(false);
  expect(m.busy(name)).toBe(false);
  expect(store.notice()?.id).toBe('1');
  release();
  await Bun.sleep(0);
  expect(m.bundles()).toEqual([]);
  expect(host.writes).toBe(1);
},3500);
