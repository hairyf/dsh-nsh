import { expect, open, test } from 'nsh/test';

test('agent tabs keep separate drafts and route follow-ups to the selected child',async()=>{
  const app=await open('./agents.fixture.tsx',{platform:'windows',width:1400,height:900,reducedMotion:true});
  const menu='id:desktop-overview', composer='id:side-composer';
  await app.waitFor(menu);
  await app.press(menu);
  await app.waitFor('id:agent-running');
  await app.waitFor('id:agent-status-completed');
  await app.press('id:overview-group-person >> text:Researcher');
  await app.waitFor(composer);
  await app.paste(composer,{text:'follow up'});
  await app.waitUntil(()=>app.value(composer)==='follow up');
  await app.press(menu);
  await app.press('id:overview-group-person >> text:Reviewer');
  await app.waitFor('id:detail-tab-agent:second');
  await app.waitUntil(()=>app.value(composer)==='');
  await app.press('id:detail-tab-agent:first');
  await app.waitUntil(()=>app.value(composer)==='follow up');
  await app.press('id:side-composer-send');
  await app.waitUntil(()=>!app.shows('id:agent-running'));
  expect(app.value(composer)).toBe('');
});
