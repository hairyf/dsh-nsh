import { expect, mock, test } from 'bun:test';

let refresh, press, tracking;
let effectWrites = 0;
const cleanups=[];
function dispose(){ for (const fn of cleanups.splice(0).reverse()) fn(); }
let active = true;
const shown = [];
mock.module('nsh', () => ({
  cleanup(fn) { cleanups.push(fn); },
  effect(fn) { const run = () => { const prev=tracking; tracking=run; fn(); tracking=prev; }; refresh=run; run(); },
  untracked(fn) { const prev=tracking; tracking=null; fn(); tracking=prev; },
  lifecycle: () => active ? 'active' : 'background',
  signal(value) {
    let sub;
    return Object.assign(() => { if (tracking) sub=tracking; return value; }, {
      set(next) {
        if (tracking) effectWrites++;
        if (next===value) return;
        value=next;
        sub?.();
      },
    });
  },
  Notifications: {
    permission: async () => 'granted',
    show: async notice => { shown.push(notice); return true; },
    on(_, fn) { press = fn; return () => {}; },
  },
}));
const { botNotifications, botSessionIds, watchBotNotifications } =
  await import("../../subscription");
const { listenForSessionNotifications, showNotification } =
  await import("../../../../../../client/app/utils/session-notifications");
mock.restore();

test("Bot activities filter requests before choosing the target and clear on detach", async () => {
  const owner = "mobile";
  const store = {
    deviceScope: () => owner,
    engineReady: () => true,
    settings: () => ({
      notificationsEnabled: true,
      notificationPreferences: { approval: false },
      lang: "en",
    }),
  };
  let team = { bots: [{ id: "x", name: "Bot", sessionId: "s" }] };
  const live = [];
  const notices = [];
  try {
    watchBotNotifications(
      store,
      owner,
      () => team,
      () => "",
    );
    botNotifications.subscribe(
      store,
      owner,
      (event, eligible) => {
        if (eligible()) notices.push(event);
      },
      (item) => live.push(item),
    );
    team = {
      ...team,
      inbox: {
        items: [
          { id: "a", group: "decide", botId: "x", kind: "approval", at: 12 },
          { id: "q", group: "decide", botId: "x", kind: "question", at: 11 },
        ],
      },
    };
    refresh();
    expect(notices.map((notice) => notice.eventId)).toEqual(["q"]);
    expect(live.at(-1)).toMatchObject({
      kind: "waiting",
      badgeCount: 0,
      target: { owner, mode: "ds-bot", path: ["bot", "x"] },
    });
  } finally {
    dispose();
  }
  expect(live.at(-1)).toBeNull();
});

test('only team-owned session IDs follow the mounted feed across shared projects', () => {
  let host = 'first';
  const store = {deviceScope:()=>host, engineReady:()=>true, settings:()=>({notificationsEnabled:false})};
  const team = {
    bots: [{id:'bot',sessionId:'direct',parts:['previous']}, {id:'legacy'}],
    rooms: [{id:'room',sessionId:'group',ownParts:['older'],parts:['member'],memberSessions:{other:'second'}}],
    agents: [{id:'agent',sessions:['ordinary']}],
  };
  try {
    watchBotNotifications(store,host,()=>team,()=> '');
    botNotifications.subscribe(store,host,()=>{});
    expect([...botSessionIds(store)]).toEqual(['direct','previous','legacy','group','member','older','second']);
    host = 'second';
    expect(botSessionIds(store)).toBeUndefined();
    host = 'first';
  } finally { dispose(); }
  expect(botSessionIds(store)).toBeUndefined();
});

test('team deltas notify once and presses preserve room vs bot identity', async () => {
  let host = 'one';
  const store = {
    deviceScope: () => host, engineReady: () => true,
    settings: () => ({notificationsEnabled:true,lang:'en'}), onSessionDone: () => () => {},
  };
  let team = {revision:1, bots:[{id:'x',name:'Bot',sessionId:'s'}], rooms:[{id:'x',name:'Room'}]};
  watchBotNotifications(store,host,()=>team,()=> 'bot:x');
  botNotifications.subscribe(store,host,showNotification);
  const update = async patch => {
    team = {...team,...patch};
    refresh();
    await Promise.resolve();
  };
  await update({questions:{s:{id:'initial'}}});
  expect(shown).toHaveLength(0);
  await update({work:{approvals:[{id:'approve',roomId:'x',sessionId:'s'}]}});
  await update({});
  active=false;
  await update({questions:{s:{id:'later'}}});
  await update({rooms:[{id:'x',name:'Room',preview:'private',lastAt:10}]});
  await update({
    inbox: {
      items: [
        { id: "update", kind: "secret", need: "replace", group: "decide", botId: "x", text: "KEY" },
        { id: "alert", kind: "event-alert", group: "fix", botId: "x", text: "private" },
      ],
    },
  });
  await update({});
  host='two';
  await update({questions:{s:{id:'wrong-host'}}});
  host='one';
  const late = update({questions:{s:{id:'after-unmount'}}});
  dispose();
  await late;
  expect(shown.map((n) => n.body)).toEqual([
    "Needs your approval",
    "Waiting for your answer",
    "New group message",
    "Waiting for a secret update",
    "Waiting for you",
  ]);
  const routes=[];
  const stop=listenForSessionNotifications(store,()=>{},()=>false,store.deviceScope,()=>{},route=>routes.push(route));
  press(shown[0]);
  press(shown[1]);
  expect(routes).toEqual([{owner:'one',mode:'ds-bot',path:['room','x']},{owner:'one',mode:'ds-bot',path:['bot','x']}]);
  stop();
});

test('handing off between poll and mounted feed keeps one baseline; disabling resets it', async () => {
  const owner = 'handoff', calls = [], delivered = [];
  const writesBefore = effectWrites;
  let enabled = true, mounted;
  const team = revision => ({revision, bots:[{id:'x',name:'X',lastAt:revision,preview:`reply-${revision}`}]});
  const store = {
    deviceScope: () => owner, engineReady: () => true,
    settings: () => ({notificationsEnabled:enabled,lang:'en'}),
    requestAsync: async (_, req) => {
      calls.push(req.body.payload);
      return {ok:true, value:team(calls.length === 1 ? 1 : 5)};
    },
  };
  try {
    botNotifications.subscribe(store, owner, event => delivered.push(event.eventId));
    await Bun.sleep(0);
    watchBotNotifications(store, owner, () => mounted, () => '');
    const detach = cleanups.pop();
    mounted = team(2);
    refresh();
    refresh();
    expect(delivered).toEqual(['activity:2']);
    enabled = false;
    refresh();
    mounted = team(3);
    enabled = true;
    refresh();
    mounted = team(4);
    refresh();
    expect(calls).toHaveLength(1);
    detach();
    await Bun.sleep(0);
    expect(calls[1].since).toBe(4);
    expect(delivered).toEqual(['activity:2','activity:4','activity:5']);
    expect(effectWrites).toBe(writesBefore);
  } finally { dispose(); }
});

test('inactive mode polls incrementally without UI and ignores a late result after cleanup', async()=>{
  const owner='inactive';
  let team={revision:1,bots:[{id:'x',name:'X'}]};
  const calls=[], delivered=[];
  const store={deviceScope:()=>owner,engineReady:()=>true,settings:()=>({notificationsEnabled:true,lang:'en'}),
    requestAsync:async (_,req)=>{calls.push(req.body.payload);return {ok:true,value:team};}};
  let next;
  const timer=globalThis.setTimeout;
  try {
    globalThis.setTimeout=fn=>{next=fn;return undefined;};
    botNotifications.subscribe(store,owner,e=>delivered.push(e));
    await Bun.sleep(0);
    expect([...botSessionIds(store)]).toEqual(['x']);
    team={...team,revision:2,work:{approvals:[{id:'new',botId:'x'}]}};
    await next();
    expect(calls[1].since).toBe(1);
    expect(delivered.map(e=>e.target.path)).toEqual([['bot','x']]);
    team={...team,revision:3,work:{approvals:[{id:'late',botId:'x'}]}};
    const pending=next();dispose();await pending;
    expect(delivered).toHaveLength(1);
    expect(botSessionIds(store)).toBeUndefined();
  } finally {globalThis.setTimeout=timer;dispose();}
});
