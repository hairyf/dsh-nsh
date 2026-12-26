import { expect, open, test } from "nsh/test";

test("environment shows tool resolution and saves each setting independently", async () => {
  const app = await open("./environment.fixture.tsx", { platform: "windows", width: 960, height: 1100, reducedMotion: true });
  await app.waitFor("text:C:/private/dsh");
  for (const text of ["versions only", "Missing", "Managed", "Compatible", "Incompatible", "System", "v22.0.1", "1.0.0 · windows-x64"]) expect(app.shows(`text:${text}`)).toBe(true);
  await app.press("text:Run diagnostics");
  await app.waitFor("text:C:/…/profiles/nsh");
  expect(app.shows("text:Connected")).toBe(true);
  await app.type("id:proxy-url", "http://localhost:7890");
  await app.press("text:Test");
  await app.waitFor("text:Proxy connected");
  await app.type("id:memory-limit", "1024");
  await app.press("id:memory-row >> text:Save");
  await app.waitFor("text:auto|1024|");
  await app.press("id:proxy-row >> text:Save");
  await app.waitFor("text:auto|1024|http://localhost:7890");
  await app.press("text:Auto (prefer user environment)"); await app.press("role:option[Managed]");
  await app.waitFor("text:managed|1024|http://localhost:7890");
  await app.waitFor("text:Saved. Applies on the next engine start.");
});

test("invalid input and failed proxy tests do not disclose RPC errors", async () => {
  const app = await open("./environment.fixture.tsx", { platform: "windows", width: 960, height: 1100, reducedMotion: true });
  await app.waitFor("id:proxy-url");
  await app.type("id:proxy-url", "bad");
  await app.press("text:Test");
  await app.waitFor("text:Proxy connection failed. Check the address.");
  expect(app.shows("text:private details")).toBe(false);
  await app.press("text:Test");
  await app.press("role:button[Close]");
  await app.waitFor("text:Proxy connection failed. Check the address.", { state: "gone" });
  await app.type("id:memory-limit", "-1");
  await app.press("id:memory-row >> text:Save");
  await app.waitFor("text:Enter 256–65536 MB or leave blank for automatic memory.");
});

test("long paths are shortened, hover reveals the original and copying uses a dismissible overlay", async () => {
  const app = await open("./environment.fixture.tsx", { platform: "windows", width: 960, height: 880, reducedMotion: true });
  await app.waitFor("text:C:/…/bin/node.exe");
  await app.hover("text:C:/…/bin/node.exe");
  await app.waitFor("text:C:/Users/test/tools/bin/node.exe");
  await app.press("text:C:/…/bin/node.exe");
  await app.waitFor("text:full path copied");
  await app.waitFor("text:Path copied to clipboard");
  await app.press("role:button[Close]");
  await app.waitFor("text:Path copied to clipboard", { state: "gone" });
  await app.press("text:Copy environment info");
  await app.waitFor("text:summary copied");
  await app.waitFor("text:Environment info copied to clipboard");
  expect(app.shows("id:app-environment-page >> text:Environment info copied to clipboard")).toBe(false);
});

test("managed command Switch saves only its own setting", async () => {
  const app = await open("./environment.fixture.tsx", { platform: "windows", width: 960, height: 1100, reducedMotion: true });
  for (const name of ["DSH", "Node.js", "npm", "pnpm"]) await app.waitFor("label:Enable " + name);
  await app.press("label:Enable DSH");
  await app.waitFor('text:{"DSH":true}');
  await app.press("label:Enable DSH");
  await app.waitFor('text:{"DSH":false}');
});
