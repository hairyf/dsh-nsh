import { expect, open, test } from "nsh/test";

test("terminal: @ completion searches the local workspace only and clears on device switch", async () => {
  const app = await open("./workspace-mention.fixture.tsx", { width: 80 * 8, height: 35 * 16 });
  const input = "id:tui-composer-input";
  await app.waitFor(input);
  await app.type(input, "@a");
  await app.waitFor("id:tui-file-picker");
  expect(app.texts().some(t => t.includes("alpha.ts"))).toBe(true);
  await app.press("id:remote");
  await app.waitUntil(() => !app.shows("id:tui-file-picker"));
  await app.type(input, "@a");
  await app.wait(150);
  expect(app.shows("id:tui-file-picker")).toBe(false);
  expect(app.texts()).toContain("Searches: 1");
});
