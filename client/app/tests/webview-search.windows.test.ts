import {open,test} from 'nsh/test';
// nsh test --target windows --headless client/app/tests/webview-search.windows.test.ts
test('WebView2: repeated search, progressive input, stable refs and trusted Enter',async()=>{
  const app=await open('./webview-search.fixture.tsx',{platform:'windows',width:610,height:810,reducedMotion:false});
  await app.waitFor("text:点击下一项", { timeout: 20_000 });
  await app.waitFor('id:browser-wave');
  await app.waitFor('text:passed');
  await app.waitFor('id:browser-hud');
  await app.waitFor('text:点击下一项');
  await app.waitFor('id:browser-pointer');
  await app.waitUntil(()=>!app.shows('id:browser-wave'));
  const width=app.layout('id:browser-caption')!.width;
  if(width<70||width>110)throw Error(`Short caption width: ${width}`);
});

test('Browser caption uses the available half-panel, not the icon width',async()=>{
  const app=await open('./browser-caption.fixture.tsx',{platform:'windows',width:480,height:320});
  await app.waitFor('id:browser-caption');
  await app.press('id:pause');
  await app.waitFor('text:Mid-gap');
  if(!app.shows('id:browser-caption'))throw Error('Caption flashed off between steps');
  const width=app.layout('id:browser-caption')!.width;
  // Text can wrap at a whole CJK glyph before ellipsizing. Allow one 12px glyph.
  if(width<218-12||width>218)throw Error(`Long caption width: ${width}`);
  await app.press('id:toggle-run');
  await app.waitFor('id:browser-finishing');
  await app.press('id:toggle-run');
  await app.waitFor('id:browser-operating');
  await app.press('id:toggle-run');
  await app.waitUntil(()=>!app.shows('id:browser-hud'));
});
