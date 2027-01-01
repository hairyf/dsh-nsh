import { expect, open, test } from 'nsh/test';

for (const platform of ['windows', 'android'] as const) {
  const desktop = platform === 'windows';
  const width = desktop ? 1280 : 390;
  const options = {
    platform,
    width,
    height: 840,
    reducedMotion: false,
    clock: {},
    safeArea: { top: desktop ? 0 : 24, left: 0, right: 0, bottom: 0 },
  };
  const check = async (app:Awaited<ReturnType<typeof open>>, title:string, message:string) => {
    const card = 'role:alert';
    await app.waitFor('text:'+title);
    await app.waitFor('text:'+message);
    const box = app.layout(card)!;
    expect(app.count(card)).toBe(1);
    expect(Math.abs(box.width - (desktop ? 340 : width - 24)) < 2).toBe(true);
    expect(box.height).toBeGreaterThan(0);
    const offset = desktop ? options.height - box.y - box.height : box.y - options.safeArea.top;
    expect(Math.abs(offset - (desktop ? 16 : 8))).toBeLessThan(3);
    expect(Math.abs(box.x - (desktop ? width - 340 - 16 : 12)) < 3).toBe(true);
    expect(app.shows('text:'+message)).toBe(true);
    await app.press('label:Close');
    expect(app.shows(card)).toBe(true);
    await app.waitUntil(()=>!app.shows(card));
    expect(app.shows('text:'+message)).toBe(false);
  };
  test(`${platform} Shell: Gallery feedback in classic and Bot`,async()=>{
    const app=await open('./notice.fixture.tsx',options);
    await app.waitFor('id:app-composer-input');
    await app.setColorScheme('light');
    await app.press('id:success');
    await check(app,'Saved','Changes applied');
    await app.press('id:info');
    await check(app,'Status','Ready');
    await app.press('id:error');
    await check(app,'Plugin','Operation failed');
    if(!desktop)await app.press('id:chat-open-drawer');
    await app.waitFor('id:mode-switch');
    await app.press('id:mode-switch');
    await app.waitFor('id:ds-bot-root');
    await app.waitFor('id:app-nav-settings');
    if (!desktop) {
      await app.back();
      await app.waitFor('id:bot-mobile-drawer', { state: 'gone' });
    }
    await app.setColorScheme('dark');
    await app.press('id:warn');
    await check(app,'Preview','Playback failed');
  });
  test(`${platform} Gallery replaces, swipes and times out a single notice even on a narrow viewport`, async () => {
    const app = await open("./notice.fixture.tsx", { ...options, width: 360 });
    await app.waitFor("id:app-composer-input");
    await app.press("id:success");
    await app.press("id:success");
    await app.press("id:error");
    await app.waitFor("text:Operation failed");
    expect(app.count("role:alert")).toBe(1);
    expect(app.shows("text:Changes applied")).toBe(false);
    const box = app.layout("role:alert")!;
    const inset = desktop ? 16 : 12;
    expect(Math.abs(box.width - (360 - 2 * inset)) < 2).toBe(true);
    expect(Math.abs(box.x - inset) < 2).toBe(true);
    await app.drag("text:Operation failed", desktop ? { x: 120, y: 0 } : { x: 0, y: -60 });
    await app.wait(300);
    expect(app.shows('role:alert')).toBe(false);
    expect(app.shows("id:notice-details")).toBe(false);
    await app.press('id:success');
    await app.wait(4000);
    expect(app.shows('text:Changes applied')).toBe(true);
    await app.wait(1800);
    expect(app.shows('role:alert')).toBe(false);
  });
  test(`${platform} Shell: notice remains accessible above an open dialog`,async()=>{
    const app=await open('./notice.fixture.tsx',options);
    await app.waitFor('id:app-composer-input');
    await app.press('id:popup');
    await app.waitFor("text:Unified search");
    await check(app,'Dialog','Popup failed');
    expect(app.shows("text:Unified search")).toBe(true);
  });
}

test('Gallery action opens the finished session after its exit', async()=>{
  const app=await open('./notice.fixture.tsx',{platform:'android',width:390,height:840,clock:{}});
  await app.waitFor('id:app-composer-input');
  await app.press('id:finish');
  await app.waitFor('text:This turn finished');
  await app.press('role:button[Open]');
  await app.wait(300);
  await app.waitFor('text:Opened job');
  expect(app.shows('text:This turn finished')).toBe(false);
});
