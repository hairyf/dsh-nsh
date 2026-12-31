import { test } from "node:test";
import assert from "node:assert/strict";
import { replyStatus, transition, elapsedLabel } from "../../app/conversation/reply-status.ts";
import { withLocale } from "../../app/conversation/conversation-text.ts";
const bot = { kind: "bot", id: "a", name: "Atlas", sessionId: "part" };
const room = { kind: "room", id: "r", name: "Room" };
const agent = { kind: "agent", id: "x", name: "Writer" };
const bots = [bot, { id: "b", name: "Bob" }];
const status = (work, target = bot, desktop = true, page, extra) =>
  withLocale("zh", () => replyStatus({ bots, work, ...extra }, target, page, desktop));
const direct = (detail, ...args) => status({ bots: { a: detail } }, ...args);
const step = (prev, status, now, desktop = false, owner = "one") =>
  transition(prev, owner, status, now, desktop, false, "zh");

test('Foreground work cannot leak across DM, group, Agent or stale pages', () => {
  const group = {botId:'a', roomId:'r', tool:'read', speaking:true};
  for (const desktop of [true,false]) {
    assert.deepEqual(status({rooms:{r:[group]}},bot,desktop,undefined,{activity:{a:'working'}}), {canStop:false});
    assert.deepEqual(status({bots:{a:group}},bot,desktop), {canStop:false});
    assert.deepEqual(status({},room,desktop,{running:true,speaking:'a'}), {canStop:false});
    assert.deepEqual(status({agents:{x:{since:123}}},agent,desktop), {canStop:true});
    assert.deepEqual(status({},agent,desktop), {canStop:false});
    assert.deepEqual(status({},bot,desktop,undefined,{activity:{a:'waiting'}}), {canStop:false});
  }
  assert.equal(status({rooms:{r:[group]}},room).speakers[0].label, 'Atlas · 打开文件…');
  assert.equal(status({rooms:{r:[{...group,tool:undefined}]}},room).speakers[0].label, 'Atlas 正在输入…');
});
test('Server clock, steering, hidden text stream, work preparation and local subagent', () => {
  const work = {turns:{part:5000}, bots:{a:{tool:'web_search',since:1000,toolSince:5100}}};
  assert.equal(status(work).entry.since,5000);
  assert.equal(status(work).entry.label,'上网搜索…');
  work.steered={part:6200};
  assert.equal(status(work).entry.key,'input:6200');
  assert.equal(status(work).entry.since,6200);
  assert.equal(direct({tool:'cli',note:'Waiting on subagent · Reviewer'}).entry.label,'等待子 Agent · Reviewer…');
  assert.equal(direct({tool:'cli',note:'▸ Run `never echo arguments`'}).entry.label,'运行命令…');
  assert.equal(direct({switching:true,folder:true,since:70}).entry.label,'正在切换工作文件夹…');
  assert.equal(direct({tool:'capabilities'}).canStop,false);
  assert.equal(direct({tool:'capabilities'}).entry.label,'正在准备工具…');
  const stream = {items:[{kind:'bot',live:true}]};
  assert.deepEqual(direct({},bot,true,stream),{canStop:true});
  assert.deepEqual(direct({tool:'read'},bot,true,stream),{canStop:true});
  const tail = {items:[{kind:'bot',live:true,time:30},{kind:'steps',tools:[{name:'old'}]}]};
  assert.deepEqual(direct({tool:'read',toolSince:20},bot,true,tail),{canStop:true});
  assert.equal(direct({tool:'bash',toolSince:31},bot,true,tail).entry.label,'运行命令…');
  const waiting = {bots,work:{bots:{a:{tool:'cli',note:'Waiting on subagent'}}}};
  assert.deepEqual(replyStatus(waiting,bot,tail,true),{canStop:true});
  assert.equal(replyStatus(waiting,bot,tail,true,true).entry.state,'waiting');
  assert.equal(elapsedLabel(3661999),'1h 1m 1s');
  assert.equal(status({rooms:{r:[{botId:'a',since:1,tool:'task'},{botId:'b',since:20}]}},room).entry.since,20);
});
test('Mobile: first speaker, immediate replacement, phrase hold, exit grace and target change', () => {
  const member = (id,tool) => status({rooms:{r:[{botId:id,tool}]}},room,false);
  const idle = {canStop:false};
  let model = step(undefined,member('a'),100);
  assert.equal(model.shown.text,'Atlas · 想一想…');
  model = step(model,member('a','web_search'),200);
  assert.equal(model.due,900);
  assert.equal(model.shown.text,'Atlas · 想一想…');
  model = step(model,member('b','read'),300);
  assert.equal(model.shown.text,'Bob · 打开文件…');
  model = step(model,idle,400);
  assert.equal(model.due,1000);
  model = step(model,idle,800);
  assert.equal(model.due,1000);
  model = step(model,member('b','read'),900);
  assert.equal(model.due,undefined);
  model = step(model,idle,1200);
  model = step(model,idle,1800);
  assert.equal(model.fading,true);
  assert.equal(step(model,idle,1950).shown,undefined);
  assert.equal(step(model,idle,1801,false,'two').shown,undefined);
});
test('Desktop: one phrase per action; pending cards do not manufacture or terminate a turn', () => {
  const status1 = direct({since:10});
  const first = step(undefined,status1,500,true);
  assert.ok(['想一想…','权衡一下…','理一下思路…','梳理细节…'].includes(first.shown.text));
  assert.equal(step(first,status1,2500,true).shown.text,first.shown.text);
  const request = status({bots:{a:{tool:'ask_user_question'}},approvals:[{id:'a'}]},bot,true,undefined,{questions:{part:{id:'q'}}});
  assert.equal(request.canStop,true);
  assert.equal(request.entry.state,'alert');
  const next = step(first,request,580,true);
  assert.equal(next.due,1300);
  assert.equal(step(next,request,1300,true).shown.text,request.entry.label);
  const end = step(next,{canStop:false},710,true);
  assert.equal(end.due,850);
  assert.equal(step(end,{canStop:false},850,true).shown,undefined);
});
