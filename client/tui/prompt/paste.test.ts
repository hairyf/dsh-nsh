import { expect, open, test } from "nsh/test";

const chat = "id:tui-composer-input";
const home = "id:tui-launchpad-input";
const file = "id:tui-draft-images";
const restore = "id:tui-show-text-1";

test("terminal: a long paste from the launchpad opens the full text in chat for editing", async () => {
  const app = await open("../../../scripts/screenshots/tui/tui-home.tsx", { width: 60 * 8, height: 26 * 16 });
  await app.waitFor(home);
  const text = "line\n".repeat(1000);
  await app.type(home, "review ");
  await app.paste(home, { text });
  await app.waitFor(restore);
  expect(app.value(home)).toBe("review ");
  await app.keyboard.press("alt+t");
  await app.waitFor(chat);
  await app.waitUntil(() => app.value(chat) === "review " + text);
  expect(app.shows(file)).toBe(false);
});

test("terminal: keep inline folds below 5000, then attach, restore at the caret and remove", async () => {
  const app = await open("../../../scripts/screenshots/tui/cmd.tsx", { width: 110 * 8, height: 32 * 16 });
  await app.waitFor(chat);
  await app.paste(chat, { text: "x".repeat(4999) });
  await app.waitFor("id:tui-paste-fold");
  expect(app.shows(file)).toBe(false);
  await app.keyboard.press("ctrl+z");
  await app.waitUntil(() => app.value(chat) === "");
  await app.type(chat, "AB");
  await app.keyboard.press("left");
  const text = "abcde".repeat(1000);
  await app.paste(chat, { text });
  await app.waitFor(restore);
  expect(app.value(chat)).toBe("AB");
  await app.press(restore);
  await app.waitUntil(() => app.value(chat) === "A" + text + "B");
  expect(app.shows(file)).toBe(false);
  await app.paste(chat, { text: "x".repeat(25001) });
  await app.waitFor(file);
  expect(app.shows(restore)).toBe(false);
  await app.keyboard.press("alt+delete");
  await app.waitUntil(() => !app.shows(file));
});
