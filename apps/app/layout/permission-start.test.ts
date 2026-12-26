import {open,test} from 'nsh/test';

test('DSH draft permission reaches summary and first-turn setup, explicit read-only overrides full access',async()=>{
  const app=await open('./permission-start.fixture.tsx',{platform:'windows'});
  await app.waitFor('text:danger-full-access:danger-full-access|read-only:read-only');
});
