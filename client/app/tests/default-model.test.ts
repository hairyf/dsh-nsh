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
    await app.waitFor("id:model-group-model");
    await app.press("id:conversation-choice-dialog >> text:主模型");
    await app.waitFor("text:auxiliary-model-session-title:3:primary:unset|first");
    expect(app.shows("text:自动")).toBe(true);
    await app.press("id:settings-auxiliary-model");
    await app.press("id:model-group-provider");
    await app.press("id:conversation-choice-dialog >> text:Provider A");
    await app.press("id:conversation-choice-dialog >> text:Model A");
    await app.waitFor("text:auxiliary-model:0:a/path/model:unset|first");
    await app.press("id:settings-auxiliary-model-effort");
    await app.press("id:conversation-choice-dialog >> text:High");
    await app.waitFor("text:auxiliary-model:4:high|first");
    expect(app.shows("id:settings-auxiliary-model-session-title-effort")).toBe(false);
  });
}

for(const width of [500,1200]) test(`default model ${width}: save route without changing active session`, async()=>{
  const app=await open("./default-model.fixture.tsx",{platform:"windows",width,height:800,reducedMotion:true});
  await app.waitFor("id:settings-default-model >> text:First · A");
  await app.press("id:settings-default-model");
  await app.waitFor("id:model-group-provider");
  await app.press("id:model-group-provider");
  await app.press("text:DeepSeek Official");
  await app.press("text:DeepSeek Flash");
  await app.waitFor("text:deepseek-official/group/flash:|first");
  expect(app.shows("id:model-group-provider")).toBe(false);
  expect(app.texts("id:settings-default-model").join("")).toContain("DeepSeek Flash · DeepSeek Official");
});
