import { open, test } from "nsh/test";

const out = "__OUTPUT__";
const FIXED_NOW = Date.UTC(2026, 11, 27, 12, 0, 0);

test("Supermesh README dark showcase", async () => {
  const app = await open("./fixture.tsx", {
    width: 1280,
    height: 912,
    colorScheme: "dark",
    reducedMotion: true,
    clock: { time: FIXED_NOW },
  });
  await app.waitFor("text:Recently received");
  await app.waitFor("text:Dedupe Atlas webhook retries");
  await app.waitFor("text:Export Atlas audit logs");
  await app.screenshot(`${out}/supermesh-overview.png`);

  await app.keyboard.press("mod+shift+b");
  await app.setViewport(1520, 960);
  await app.waitFor("text:Ticket Board");
  await app.waitFor("text:Add Atlas SCIM endpoints");
  await app.waitFor("text:Move Atlas sessions to Redis");
  await app.waitFor("text:Export Atlas audit logs");
  await app.screenshot(`${out}/supermesh-board.png`);
});
