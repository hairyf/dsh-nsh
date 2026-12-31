import { expect, open, test } from "nsh/test";

test("terminal /team off needs confirmation and can cancel and reopen", async () => {
  const app = await open("./terminal.fixture.tsx", {
    width: 960,
    height: 560,
    colorScheme: "dark",
  });
  const input = "id:tui-composer-input";
  await app.waitFor(input);
  await app.waitFor("text:Hello");
  for (const confirm of [false, true]) {
    await app.type(input, "/team off");
    await app.keyboard.press("enter");
    await app.waitFor("text:/team");
    if (confirm) await app.keyboard.press("down");
    await app.keyboard.press("enter");
    await app.waitFor("text:/team", { state: "gone" });
    if (!confirm) expect(app.shows("text:Enabled")).toBe(true);
  }
  await app.waitUntil(() => app.texts().some((text) => text.includes("Disabled")));
});
