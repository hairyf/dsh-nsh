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

test("archive toasts stack below the latest and keep each undo bound to its own chat", async () => {
  const app = await open("./archive.fixture.tsx", {
    platform: "windows",
    width: 1200,
    height: 800,
    colorScheme: "dark",
    reducedMotion: false,
    clock: {},
  });
  const older = "id:archive-toast-action-1";
  const newer = "id:archive-toast-action-0";
  await app.waitFor("id:sidebar-session-1");
  for (const id of [1, 0]) {
    await app.hover("id:sidebar-session-" + id);
    await app.press("id:session-archive-inline");
    await app.waitFor("id:archive-toast-action-" + id);
    await app.wait(500);
  }
  const stack = () => app.layout("id:archive-toast-stack")!.height;
  const stackedHeight = stack();
  expect(app.count("id:archive-toast")).toBe(2);
  await app.press(older);
  await app.waitFor("id:sidebar-session-1");
  expect(app.shows("id:sidebar-session-0")).toBe(false);
  await app.waitFor(older, { state: "gone" });
  await app.wait(650);
  expect(stackedHeight).toBeGreaterThan(2 * stack());
  expect(stack()).toBe(app.layout("id:archive-toast")!.height);
  expect(app.shows(newer)).toBe(true);
  await app.press("id:archive-toast-close-0");
  await app.waitFor(newer, { state: "gone" });
  expect(app.shows("id:sidebar-session-0")).toBe(false);
});
