import { expect, open, test } from 'nsh/test';
const options = { platform:'windows', width:1280, height:800, reducedMotion:true } as const;
test('cached sessions stay disabled until startup finishes', async()=>{
  const app=await open('./engine-ready.fixture.tsx',options);
  const row='id:sidebar-session-demo';
  await app.waitFor(row);
  expect(app.accessibility(row)?.disabled).toBe(true);
  await app.press('id:connect');
  expect(app.accessibility(row)?.disabled).toBe(true);
  expect(app.shows('text:no-selection')).toBe(true);
  await app.press('id:ready');
  await app.press(row);
  await app.waitFor('text:demo');
});
test('switch thumbs follow live appearance on and off',async()=>{
  const app=await open('./engine-ready.fixture.tsx',options);
  await app.press('id:dark');
  await app.waitFor('text:#000000/#000000');
  expect(app.shows('text:none/none')).toBe(true);
  await app.press('id:light');
  await app.waitFor('text:#ffffff/#ffffff');
});
