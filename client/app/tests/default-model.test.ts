import { expect, open, test } from "nsh/test";

for (const width of [500, 1200]) {
  test(`auxiliary model ${width}: save only the selected task and clear its effort`, async () => {
    const app = await open("./default-model.fixture.tsx", {
      platform: "windows",
      width,
      height: 800,
      reducedMotion: true,
      colorScheme: width === 500 ? "dark" : "light",
    });
    await app.waitFor("text:使用默认辅助模型");
    await app.press("text:使用默认辅助模型");
    await app.press("text:主模型");
    await app.waitFor("text:auxiliary-model-session-title:3:primary:unset|first");
    expect(app.shows("text:自动")).toBe(true);
  });
}

for(const width of [500,1200]) test(`default model ${width}: save route without changing active session`, async()=>{
  const app=await open("./default-model.fixture.tsx",{platform:"windows",width,height:800,reducedMotion:true});
  await app.waitFor("text:First");
  await app.press("id:settings-default-model");
  await app.waitFor("id:model-group-provider");
  await app.press("id:model-group-provider");
  await app.press("text:DeepSeek Official");
  await app.press("text:DeepSeek Flash");
  await app.waitFor("text:deepseek-official/group/flash:|first");
  expect(app.shows("id:model-group-provider")).toBe(false);
  expect(app.shows("text:DeepSeek Flash")).toBe(true);
});
