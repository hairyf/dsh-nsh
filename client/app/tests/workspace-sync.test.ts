import { expect, open, test } from 'nsh/test';

test('DSH workspace list replaces cache, follows external changes and clears on empty',async()=>{
  const app=await open('./workspace-sync.fixture.tsx',{platform:'windows',width:900,height:600,clock:{}});
  const clock=app.clock!;
  clock.pause();
  await clock.runFor(300);
  expect(app.shows('text:alpha')).toBe(true);
  await app.press('id:change');
  await clock.runFor(5400);
  expect(app.shows('text:beta')).toBe(true);
  await app.press('id:draft');
  expect(app.shows('text:/beta')).toBe(true);
  await app.press('id:clear');
  await clock.runFor(5400);
  expect(app.shows('text:empty')).toBe(true);
});
