import {open,test,expect} from 'nsh/test';
test('reasoning effort follows model and switches on a draft',async()=>{
  const app=await open('./effort.fixture.tsx',{platform:'windows',width:820,height:600,reducedMotion:true});
  await app.waitFor('text:中');
  expect(app.layout('id:app-composer-input')!.height).toBe(52);
  await app.press('id:app-composer-plus');
  await app.press('text:规划模式');
  expect(app.accessibility('id:app-composer-plus')?.selected).toBe(true);
  for(const width of [820,360]){
    await app.setViewport(width,600);
    const model=app.layout('id:chat-model')!,send=app.layout('id:app-composer-send')!;
    expect(model.y+model.height/2).toBe(send.y+send.height/2);
    expect(model.x+model.width<=send.x && send.x+send.width<=width).toBe(true);
  }
  await app.press("id:chat-model");
  await app.waitFor("id:chat-effort-slider");
  await app.press("id:chat-effort-high");
  await app.press("id:chat-model");
  await app.setViewport(820, 600);
  await app.waitFor("text:高");
  await app.press("id:chat-model");
  expect(app.accessibility("id:chat-effort-high")?.selected).toBe(true);
  await app.press("id:chat-effort-inherit");
  await app.press("id:chat-model");
  await app.waitFor("text:默认");
});
