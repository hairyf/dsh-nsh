import { expect, open, test } from "nsh/test";

const phone = { width: 390, height: 800, platform: "android" } as const;

for (const name of ["Atlas", "Group"]) {
  test(`DS Bot Android: ${name} back steps through folder, settings, details and chat`, async () => {
    const app = await open("../fixtures/bot.fixture.tsx", phone);
    await app.waitFor(`text:${name}`);
    await app.press(`text:${name}`);
    await app.waitFor(name === "Atlas" ? "text:Hello" : "text:Group reply");
    await app.press("id:bot-details");
    await app.press("id:bot-edit-settings");
    const search = "id:bot-folder-search";
    if (name === "Group") {
      await app.press("id:bot-mode");
      await app.waitFor("label:Filter choices");
      await app.back();
      await app.waitFor("id:bot-edit-name");
    }
    const folder = app.layout("id:bot-folder")!,
      permission = app.layout("id:bot-permission")!;
    expect(folder.x).toBe(permission.x);
    expect(folder.width).toBe(permission.width);
    expect(folder.height).toBe(permission.height);
    await app.press("id:bot-folder");
    await app.waitFor("id:bot-folder-backdrop");
    await app.waitFor(search);

    await app.back();
    await app.waitFor(search, { state: "gone" });
    await app.waitFor("id:bot-edit-name");
    expect(app.shows(search)).toBe(false);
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
  const app = await open("../fixtures/bot.fixture.tsx", phone);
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

test("DS Bot Android: cancelling the group avatar picker leaves the editor intact", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", phone);
  await app.waitFor("text:Group");
  await app.press("text:Group");
  await app.waitFor("text:Group reply");
  await app.press("id:bot-details");
  await app.press("id:bot-edit-settings");
  await app.press("id:bot-edit-avatar");
  app.onPick(() => null);
  await app.press("text:Browse files");
  await app.waitFor("text:Browse files");
  expect(app.picks().length).toBe(1);
  expect(app.picks()[0].kind).toBe("images");
  expect(app.picks()[0].limit).toBe(1);
  expect(app.shows("id:file-picker-dialog")).toBe(false);
});
