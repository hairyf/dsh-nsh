import { expect, open, test } from "nsh/test";

const phone = { width: 390, height: 800, platform: "android" } as const;

for (const name of ["Atlas", "Group"]) {
  test(`DS Bot Android: ${name} back steps through folder, settings, details and chat`, async () => {
    const app = await open("./bot.fixture.tsx", phone);
    await app.waitFor(`text:${name}`);
    await app.press(`text:${name}`);
    await app.waitFor(name === "Atlas" ? "text:Hello" : "text:Group reply");
    await app.press("id:bot-details");
    await app.press("id:bot-edit-settings");
    await app.press("id:bot-folder");
    await app.waitFor("id:bot-folder-search");

    await app.back();
    await app.waitFor("id:bot-folder-search", { state: "gone" });
    await app.waitFor("id:bot-edit-name");
    expect(app.shows("id:bot-folder-search")).toBe(false);
    await app.back();
    await app.waitFor("id:bot-edit-settings");
    expect(app.shows("id:bot-detail-back")).toBe(false);
    await app.back();
    await app.waitFor("id:bot-details");
    expect(app.shows("id:bot-detail-pane")).toBe(false);
    await app.back();
    await app.waitFor("id:bot-open-search");
  });
}

test("DS Bot Android: direct folder back never inserts settings; closing removes listeners", async () => {
  const app = await open("./bot.fixture.tsx", phone);
  await app.waitFor("text:Atlas");
  await app.press("text:Atlas");
  await app.waitFor("text:Hello");
  await app.press("id:bot-details");
  await app.press("id:bot-folder");
  await app.waitFor("id:bot-folder-search");
  await app.back();
  await app.waitFor("id:bot-folder-search", { state: "gone" });
  await app.waitFor("id:bot-edit-settings");
  expect(app.shows("id:bot-edit-name")).toBe(false);
  await app.press("id:bot-edit-settings");
  await app.press("id:bot-close-details");
  await app.waitFor("id:bot-details");
  await app.back();
  await app.waitFor("id:bot-open-search");
});
