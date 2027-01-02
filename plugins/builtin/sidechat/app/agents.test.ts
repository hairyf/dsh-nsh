import { expect, open, test } from 'nsh/test';

test("Overview reuses the saved side conversation and its unsent draft", async () => {
  const app = await open("./agents.fixture.tsx", {
    platform: "windows",
    width: 1400,
    height: 900,
    reducedMotion: true,
  });
  const menu = "id:desktop-overview",
    composer = "id:side-composer";
  await app.waitFor(menu);
  await app.press(menu);
  await app.waitFor("id:side-open-saved");
  await app.press("id:side-open-saved");
  await app.waitFor("id:detail-tab-plugin:side-1 >> text:Saved side");
  await app.paste(composer, { text: "resume" });
  await app.waitUntil(() => app.value(composer) === "resume");
  await app.press(menu);
  await app.waitFor("id:side-open-saved");
  await app.press("id:side-open-saved");
  expect(app.shows("id:detail-tab-plugin:side-2")).toBe(false);
  expect(app.value(composer)).toBe("resume");
  await app.press("id:side-composer-send");
  await app.waitUntil(() => app.value(composer) === "");
  await app.waitFor("id:chat-loading >> text:Working");
});

test('agent tabs keep separate drafts and route follow-ups to the selected child',async()=>{
  const app=await open('./agents.fixture.tsx',{platform:'windows',width:1400,height:900,reducedMotion:true});
  const menu='id:desktop-overview', composer='id:side-composer';
  await app.waitFor(menu);
  await app.press(menu);
  await app.waitFor('id:agent-running');
  await app.waitFor('id:agent-status-completed');
  await app.press('id:overview-group-person >> text:Researcher');
  await app.waitFor(composer);
  await app.waitFor("id:chat-agent-title >> text:Researcher");
  await app.waitFor('id:side-effort >> text:Effort · Medium');
  await app.press('id:side-effort');
  await app.press('text:High');
  await app.waitFor('id:side-effort >> text:Effort · High');
  await app.press('id:app-composer-surface >> id:chat-model');
  expect(app.shows('id:chat-effort-options >> text:Medium')).toBe(true);
  await app.keyboard.press('escape');
  await app.paste(composer,{text:'follow up'});
  await app.waitUntil(()=>app.value(composer)==='follow up');
  await app.press(menu);
  await app.press('id:overview-group-person >> text:Reviewer');
  await app.waitFor('id:detail-tab-agent:second');
  await app.waitFor("id:chat-agent-title >> text:Reviewer");
  await app.waitUntil(()=>app.value(composer)==='');
  await app.waitFor('id:side-effort >> text:Effort · Medium');
  await app.press('id:detail-tab-agent:first');
  await app.waitFor("id:chat-agent-title >> text:Researcher");
  await app.press("id:chat-title-pill");
  await app.waitFor("id:chat-agent-title", { state: "gone" });
  await app.press("id:chat-panel-key");
  await app.waitFor("id:chat-agent-title >> text:Researcher");
  await app.waitFor('id:side-effort >> text:Effort · High');
  await app.waitUntil(()=>app.value(composer)==='follow up');
  await app.press('id:side-composer-send');
  await app.waitUntil(()=>!app.shows('id:agent-running'));
  expect(app.value(composer)).toBe('');
});
