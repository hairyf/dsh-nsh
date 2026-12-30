import { expect, open, test } from "nsh/test";

const fixture = "./ssh-preview.fixture.tsx";
const options = { platform: "windows", width: 320, height: 512, reducedMotion: true } as const;
const shortcut = "id:launcher-preview-suggestion";
const field = "id:ssh-preview-port";
const submit = "id:ssh-preview-submit";

test("the suggested remote port opens once and never follows a different conversation", async () => {
  const app = await open(fixture, options);
  await app.waitFor(shortcut);
  const action = app.layout(shortcut)!;
  expect(action.x > 0 && action.x + action.width <= options.width).toBe(true);
  await app.press(shortcut);
  await app.waitUntil(() => app.texts("id:requests").join("") === "5173");
  await app.press("id:switch");
  await app.waitUntil(() => !app.shows(shortcut));
  await app.press("text:预览远程端口");
  expect(app.texts("id:requests").join("")).toBe("5173,form");
});

test("invalid ports are correctable in place and the form blocks duplicate requests", async () => {
  const app = await open(fixture, options);
  await app.waitFor(field);
  expect(app.enabled(submit)).toBe(false);
  await app.type(field, "65536");
  await app.waitFor("id:ssh-preview-error");
  expect(app.enabled(submit)).toBe(false);
  await app.clear(field);
  await app.type(field, "3000");
  await app.waitUntil(() => app.enabled(submit));
  expect(app.shows("id:ssh-preview-error")).toBe(false);
  const input = app.layout(field)!;
  const button = app.layout(submit)!;
  expect(input.x + input.width <= button.x && button.x + button.width <= options.width).toBe(true);
  await app.press(submit);
  // A busy gallery button keeps focus but must ignore a second activation.
  await app.press(submit);
  expect(app.texts("id:requests").join("")).toBe("3000");
});

test("a disconnected workspace removes its shortcut and keeps the port editable", async () => {
  const app = await open(fixture, options);
  await app.waitFor(shortcut);
  await app.type(field, "8080");
  await app.waitUntil(() => app.enabled(submit));
  await app.press("id:disconnect");
  await app.waitFor("text:请先重新连接工作区。");
  expect(app.enabled(submit)).toBe(false);
  expect(app.enabled(field)).toBe(true);
  expect(app.shows(shortcut)).toBe(false);
  expect(app.value(field)).toBe("8080");
});

test("IPv6 port shortcut preserves family and disabling Execution Host hides the preview entry", async () => {
  const app = await open(fixture, options);
  await app.waitFor(shortcut);
  await app.press("id:ipv6");
  await app.waitFor("text:打开 8080");
  await app.press(shortcut);
  await app.waitUntil(() => app.texts("id:requests").join("") === "[::1]:8080");
  await app.press("id:toggle-exec");
  await app.waitUntil(() => !app.shows("id:workspace-launcher >> text:预览远程端口"));
  expect(app.shows(shortcut)).toBe(false);
});
