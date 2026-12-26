import { expect, open, test } from "nsh/test";

const phone = { width: 390, height: 800, platform: "android" } as const;
const desktop = { width: 1000, height: 800, platform: "windows" } as const;
const multi = "role:switch[Multiple]";

test("DS Bot folders: stage, promote an extra, commit once and collapse to single", async () => {
  const app = await open("./folder.fixture.tsx", phone);
  await app.press("id:bot-folder");
  await app.waitFor("text:Alpha");
  await app.press(multi);
  await app.press("text:Alpha");
  await app.press("text:Beta");
  await app.waitFor("text:Done (3)");
  expect(app.shows("text:writes:0 primary: extras:")).toBe(true);
  await app.press("role:option[Team workspace]");
  await app.waitFor("text:Done (2)");
  await app.press("id:bot-folder-done");
  await app.waitFor("text:writes:1 primary:/work/alpha extras:/work/beta");
  await app.press("id:bot-folder");
  await app.waitFor("text:Done (2)");
  await app.press(multi);
  await app.press("id:bot-folder-done");
  await app.waitFor("text:writes:2 primary:/work/alpha extras:");
});

test("DS Bot folders: browser back and staged multi cancellation never write", async () => {
  const app = await open("./folder.fixture.tsx", phone);
  await app.press("id:room");
  await app.waitFor("text:Each Bot's own folder");
  await app.press(multi);
  await app.press("text:Browse folders…");
  await app.waitFor("text:Project");
  await app.press("text:Add");
  await app.waitFor("text:Remove");
  await app.back();
  await app.waitFor("id:room-search");
  await app.waitFor("text:Done (2)");
  await app.back();
  await app.waitFor("id:room-search", { state: "gone" });
  await app.waitFor("text:writes:0 primary: extras:");
});

test("DS Bot folders: creation accepts typed paths, deduplicates and preserves primary", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:new");
  await app.waitFor("text:Alpha");
  await app.press(multi);
  await app.press("text:Enter paths…");
  await app.type("id:bot-folder-path", "/work/a\n/work/a\n/work/b");
  await app.press("id:bot-folder-choose");
  await app.waitFor("text:Done (3)");
  await app.press("id:new-done");
  await app.waitFor("text:writes:1 primary: extras:/work/a,/work/b");
});

test("DS Bot folders: team and private only allow single, disabled cannot open", async () => {
  const app = await open("./folder.fixture.tsx", phone);
  await app.press("id:bot-workspace");
  await app.waitFor("text:Alpha");
  expect(app.shows(multi)).toBe(false);
  await app.press("text:Alpha");
  await app.waitFor("text:team:/work/alpha");
  await app.press("id:private");
  await app.waitFor("text:Alpha");
  expect(app.shows(multi)).toBe(false);
  await app.press("text:Enter a path…");
  await app.type("id:bot-folder-path", "/work/ignored");
  await app.press("text:Cancel");
  await app.waitFor("text:writes:0 primary: extras:");
  let code;
  try {
    await app.press("id:locked");
  } catch (e) {
    code = (e as { code: string }).code;
  }
  expect(code).toBe("ERR_NSH_TEST_DISABLED");
  expect(app.shows("id:locked-search")).toBe(false);
});

test("DS Bot folders: search path and retry the exact failed save", async () => {
  const app = await open("./folder.fixture.tsx", desktop);
  await app.press("id:bot-folder");
  await app.waitFor("text:Beta");
  await app.type("id:bot-folder-search", "/work/beta");
  await app.waitFor("text:Alpha", { state: "gone" });
  await app.press("text:Beta");
  await app.waitFor("text:Try saving again");
  await app.press("text:Retry");
  await app.waitFor("text:writes:2 primary:/work/beta extras:");
});
