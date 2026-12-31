import { expect, open, test } from "nsh/test";

test("provider service filters the active device catalog and exposes no credential details", async () => {
  const app = await open("./cordis.fixture.tsx");
  await app.press("id:providers");
  await app.waitFor("text:provider:google/true/custom");
  await app.press("id:revoke");
  await app.waitUntil(() => !app.shows("id:providers"));
});

test("a local extension consumes a built-in service only while its DSH component and grant are active", async () => {
  const app = await open("./cordis.fixture.tsx");
  await app.waitFor("text:Authorized");
  expect(app.shows("text:Input")).toBe(false);
  await app.press("id:plugin");
  await app.waitFor("text:Input");
  expect(app.shows("id:request")).toBe(false);
  await app.press("id:component");
  await app.waitFor("text:A1");
  await app.press("id:component");
  await app.waitUntil(() => !app.shows("id:request"));
  expect(app.shows("text:Input")).toBe(true);
  await app.press("id:component");
  await app.waitFor("text:A1");
  await app.press("id:request");
  await app.press("id:switch");
  await app.waitFor("text:B1");
  await app.press("id:reply");
  await app.waitFor("text:expired");
  await app.press("id:restart");
  await app.waitFor("text:B2");
  await app.press("id:revoke");
  await app.waitUntil(() => !app.shows("text:Authorized"));
  expect(app.shows("id:request")).toBe(false);
  expect(app.shows("text:Input")).toBe(true);
  await app.press("id:revoke");
  await app.waitFor("text:B2");
  await app.press("id:plugin");
  await app.waitUntil(() => !app.shows("id:request") && !app.shows("text:Input"));
  await app.press("id:plugin");
  await app.waitFor("text:B2");
  expect(app.count("id:request")).toBe(1);
});

test("only optional built-ins offer a local switch and their services follow the active device", async () => {
  const app = await open("./cordis.fixture.tsx");
  await app.waitFor("text:Switches 1");
  expect(app.shows("text:Local A")).toBe(false);
  await app.press("id:toggle");
  await app.waitFor("text:Local A");
  await app.press("id:plugin");
  await app.waitFor("text:Managed");
  await app.press("id:switch");
  await app.waitFor("text:Local B");
  await app.press("id:revoke");
  await app.waitUntil(() => !app.shows("text:Local B"));
  expect(app.shows("text:Managed")).toBe(true);
  await app.press("id:revoke");
  await app.waitFor("text:Local B");
  await app.press("id:toggle");
  await app.waitUntil(() => !app.shows("text:Local B"));
  await app.press("id:plugin");
  await app.waitUntil(() => !app.shows("text:Managed"));
});
