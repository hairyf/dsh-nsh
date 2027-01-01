import {expect,open,test} from 'nsh/test';

test('active archive can be canceled before stopping work',async()=>{
  const app=await open('./archive.fixture.tsx',{platform:'windows',width:1280,height:850,reducedMotion:true});
  const active='role:treeitem[Active work, running]';
  await app.waitFor(active);
  for(const action of ['Cancel','Stop and archive']){
    await app.hover(active);
    await app.press('id:session-archive-inline');
    await app.waitFor('id:session-archive-progress');
    expect(app.shows('id:session-archive-inline')).toBe(false);
    expect(app.shows(active)).toBe(true);
    await app.waitFor('text:Stop work and archive?');
    expect(app.shows("id:archive-toast")).toBe(false);
    await app.press('text:'+action);
    await app.waitUntil(()=>!app.shows('text:Stop work and archive?'));
    expect(app.shows(active)).toBe(action==='Cancel');
    expect(app.shows("id:archive-toast")).toBe(action === "Stop and archive");
  }
  await app.press("id:archive-toast >> label:Undo");
  await app.waitFor("id:sidebar-session-3");
});

test("archive undo is clickable above the open drawer", async () => {
  const app = await open("./archive.fixture.tsx", {
    platform: "android",
    width: 390,
    height: 844,
    reducedMotion: true,
  });
  await app.waitFor("id:chat-open-drawer");
  await app.press("id:chat-open-drawer");
  const other = "id:sidebar-session-1";
  await app.longPress(other);
  await app.press("id:session-archive");
  await app.waitFor("id:archive-toast");
  expect(app.shows(other)).toBe(false);
  await app.press("id:archive-toast >> label:Undo");
  await app.waitFor(other);
});
