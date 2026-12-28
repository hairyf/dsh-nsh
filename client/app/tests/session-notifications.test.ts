import { expect, open, test } from "nsh/test";

for (const [platform, width, colorScheme] of [
  ["windows", 1280, "light"],
  ["windows", 480, "dark"],
  ["android", 390, "light"],
  ["ios", 390, "dark"],
] as const) {
  test(`${platform} ${width}: a pending press follows one device choice and cannot reopen archived sessions`, async () => {
    const app = await open("./session-notifications.fixture.tsx", {
      platform,
      width,
      height: 850,
      colorScheme,
    });
    for (const action of ["archive", "classic", "archive", "sample", "C", "B", "discover"])
      await app.press(`id:${action}`);
    expect(app.texts("id:log")).toEqual(["-/connect:B"]);
    for (const action of ["classic", "A", "sample", "B"]) await app.press(`id:${action}`);
    expect(app.texts("id:log")).toEqual(["-/connect:B/connect:A/A:chat/connect:B/B:group:chat"]);
  });
}

test("changing devices cancels discovery and old eligibility even after returning to the same owner", async () => {
  const app = await open("./session-notifications.fixture.tsx");
  for (const action of ["finish", "sample", "B", "A", "check", "discover", "B"])
    await app.press(`id:${action}`);
  expect(app.texts("id:log")).toEqual(["-/This turn finished/connect:B/stale"]);
  for (const action of ["finish", "toggle", "toggle", "check"]) await app.press(`id:${action}`);
  expect(app.texts("id:log")).toEqual([
    "-/This turn finished/connect:B/stale/This turn finished/stale",
  ]);
});

test("summary and transcript confirmation in either order notify only once per request", async () => {
  const app = await open("./session-notifications.fixture.tsx");
  for (const action of ["waiting", "first", "running", "resolve", "second", "waiting"])
    await app.press(`id:${action}`);
  expect(app.texts("id:log")).toEqual(["-/Needs approval/Needs approval"]);
});

test("a confirmed request expires when resolved even if the summary has not caught up", async () => {
  const app = await open("./session-notifications.fixture.tsx");
  for (const action of ["waiting", "first", "check", "resolve", "check", "first", "second"])
    await app.press(`id:${action}`);
  expect(app.texts("id:log")).toEqual(["-/Needs approval/valid/stale/Needs approval"]);
});

test("running transcript requests use event identity, not a turn's shared timestamp or raw arguments", async () => {
  const app = await open("./session-notifications.fixture.tsx");
  for (const action of ["first", "resolve", "check", "first", "second", "question", "finish"])
    await app.press(`id:${action}`);
  expect(app.texts("id:log")).toEqual([
    "-/Needs approval/stale/Needs approval/Needs your answer/This turn finished",
  ]);
});
