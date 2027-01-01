import { open, test } from "nsh/test";

test("terminal manages registered providers with the plugin's initial and explicit states", async () => {
  const app = await open("./provider-registration.fixture.tsx", { width: 80 * 8, height: 28 * 16 });
  await app.waitFor("text:Disable");
  await app.keyboard.press("enter");
  await app.keyboard.press("enter");
  await app.waitFor("text:Enable");
  await app.keyboard.press("enter");
  await app.keyboard.press("enter");
  await app.waitFor("text:Disable");
});
