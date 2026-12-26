import {open,test,expect} from 'nsh/test';
test('reasoning effort follows model and switches on a draft',async()=>{
  const app=await open('./effort.fixture.tsx',{platform:'windows',width:820,height:600,reducedMotion:true});
  await app.waitFor('text:思考 · 中');
  for(const width of [820,360]){
    await app.setViewport(width,600);
    const model=app.layout('id:chat-model')!,effort=app.layout('id:chat-effort')!;
    expect(effort.y===model.y&&effort.x>=model.x+model.width&&effort.x+effort.width<=width+1).toBe(true);
  }
  await app.press('id:chat-effort');
  await app.waitFor('text:高');
  await app.press('text:高');
  await app.waitFor('text:思考 · 高');
});
