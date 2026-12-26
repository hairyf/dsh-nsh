import { expect, mock, test } from 'bun:test';

const shown: string[] = [];
let press: (event: {id:string}) => void;
let refresh: () => void;
let permission = 'granted', prompts = 0, accepted = true;
mock.module('nsh', () => ({
  effect(fn:()=>void){ refresh = fn; fn(); },
  untracked(fn:()=>void){ fn(); },
  signal<T>(value:T){ return Object.assign(()=>value,{set(next:T){value=next; refresh();}}); },
  Notifications: {
  permission: async () => permission,
  requestPermission: async () => { prompts++; return 'granted'; },
  show: async ({id}:{id:string}) => { if (accepted) shown.push(id); return accepted; },
  on: (_:string, listener:typeof press) => {press = listener; return () => {};},
}}));
const {listenForSessionNotifications,showNotification,requestNotificationPermission} = await import('../../app/utils/session-notifications');
mock.restore();

test('a notification for A never opens the same session ID on B', async () => {
  let host = 'A';
  const opened: string[] = [];
  let finish!: (row:typeof session) => Promise<void>;
  const session = {id:'42:1', title:'Conversation',updatedAt:1,messageCount:2};
  let ready=true, loaded=true;
  const stop = listenForSessionNotifications({
    onSessionDone(listener:typeof finish){finish = listener;return () => {};},
    settings:()=>({notificationsEnabled:true}), engineReady:()=>ready, sessions:()=>loaded?[session]:[],
  } as never, id=>opened.push(`${host}/${id}`), ()=>false, ()=>host, ()=>opened.push('devices'));
  await Promise.all([finish(session), finish(session)]);
  await finish(session);
  expect(shown).toHaveLength(1);
  host = 'B';
  press({id:shown[0]});
  expect(opened).toEqual(['devices']);
  press({id:'session:42:1'});
  press({id:'classic:v2:malformed'});
  ready=false;
  host = 'A';
  refresh();
  loaded=false;
  ready=true;
  refresh();
  expect(opened).toEqual(['devices']);
  loaded=true;
  refresh();
  refresh();
  expect(opened).toEqual(['devices','A/42:1']);
  const pending = finish({...session,updatedAt:2});
  host = 'B';
  await pending;
  expect(shown).toHaveLength(1);
  host='A';
  await finish({...session,updatedAt:2});
  expect(shown).toHaveLength(2);
  press({id:'classic:v2:["A","42:1"]'});
  expect(opened).toEqual(['devices','A/42:1','A/42:1']);
  stop();
});

test('shared permission, failed delivery retry and mode-specific paths', async () => {
  const target={owner:'remote',mode:'other',path:['group','42:1']};
  const event={target,eventId:'done',title:'Task',body:'Finished'};
  permission='default';
  accepted=false;
  await Promise.all([showNotification(event,()=>true),showNotification({...event,eventId:'next'},()=>true)]);
  expect(prompts).toBe(0);
  await Promise.all([requestNotificationPermission(),requestNotificationPermission()]);
  expect(prompts).toBe(1);
  permission='granted';
  expect(await showNotification(event,()=>true)).toBe(false);
  accepted=true;
  permission='granted';
  expect(await showNotification(event,()=>true)).toBe(true);
  expect(await showNotification(event,()=>true)).toBe(false);
  const id=shown.at(-1)!;
  const opened:unknown[]=[];
  let host='local';
  const stop=listenForSessionNotifications({onSessionDone:()=>()=>{},engineReady:()=>true} as never,
    ()=>opened.push('classic'),()=>false,()=>host,owner=>opened.push(owner),route=>opened.push(route));
  press({id});
  expect(opened).toEqual(['remote']);
  host='remote';
  refresh();
  expect(opened).toEqual(['remote',target]);
  host='local';
  press({id});
  stop();
  host='remote';
  refresh();
  expect(opened).toEqual(['remote',target,'remote']);
});

test('foreground avoids system permission and shares a session revision across streams only on its owner', async () => {
  const initial=shown.length;
  const event={target:{owner:'device',mode:'classic',path:['s']},sessionUpdate:['s',12] as [string,number],eventId:'completed',title:'Session',body:'Done'};
  const displayed:string[]=[];
  permission='denied';
  expect(await showNotification(event,()=>true,item=>{displayed.push(item.title);return true;})).toBe(true);
  permission='granted';
  const other={...event,target:{owner:'device',mode:'other',path:['group','b']},eventId:'changed'};
  expect(await showNotification(other,()=>true)).toBe(false);
  expect(await showNotification({...other,target:{...other.target,owner:'another'}},()=>true)).toBe(true);
  expect(displayed).toEqual(['Session']);
  expect(shown).toHaveLength(initial+1);
});

test('deep link waits for plugin discovery, rejects malformed paths and consumes disabled targets',()=>{
  let ready:boolean|undefined;
  const log:string[]=[];
  const stop=listenForSessionNotifications({onSessionDone:()=>()=>{},engineReady:()=>true} as never,
    ()=>{},()=>false,()=> 'a',()=>log.push('devices'),t=>log.push(t.path[1]),{
      accepts:t=>t.mode==='other' && t.path.length===2,
      modeReady:()=>ready,unavailable:()=>log.push('disabled'),
    });
  press({id:'dsh:v3:["b","other","invalid"]'});
  stop.route({owner:'a',mode:'other',path:['group','x']});
  expect(log).toEqual([]);
  ready=true;refresh();refresh();
  ready=false;press({id:'dsh:v3:["a","other","group","y"]'});
  ready=true;refresh();
  expect(log).toEqual(['x','disabled']);
  stop();
});
