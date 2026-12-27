import { open, test } from "nsh/test";

const out = "__OUTPUT__";

test("browser controls", async () => {
  const app = await open("./fixture.tsx", {
    width: 1440,
    height: 820,
    uiScale: 2,
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.waitFor("text:Always allow");
  await app.waitFor("id:browser-stop");
  await app.waitFor("id:browser-caption");
  await app.screenshot(`${out}/browser.png`);
});
