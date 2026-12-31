import { expect, open, test } from "nsh/test";

const fixture = "./history-fill.fixture.tsx";
const desktop = { platform: "windows", width: 1180, height: 600, reducedMotion: true } as const;
const list = "id:app-message-list", earlier = "id:bot-earlier";

type Driver = Awaited<ReturnType<typeof open>>;

// List slots are never recycled. Verify the actual viewport intersection, not
// whether the headless tree still contains a mounted header or overscan row.
function geometry(app: Driver, phase: string) {
  const viewport = app.layout(list)!;
  const title = app.layout("id:bot-conversation-header")!;
  const button = app.layout(earlier), latest = app.layout("text:Latest");
  const row = app.layout("id:app-msg-latest");
  const top = Math.max(viewport.y, title.y + title.height), bottom = viewport.y + viewport.height;
  const diagnostic = JSON.stringify({ phase, viewport, title, button, latest, row,
    first: app.layout("text:Line 81"), anchor: app.layout("text:Line 82"), trace: app.texts("id:trace") });
  return {
    offscreen() {
      if (button && button.y + button.height > viewport.y + 1)
        throw Error(`Earlier header did not scroll above the viewport: ${diagnostic}`);
    },
    tail() {
      // UserMessage includes a reserved action strip below its text. Measure
      // the entire row: desktop row padding (13) + List bottom padding (16).
      if (!row || row.clipped || row.hidden || row.y < top || Math.abs(bottom - row.y - row.height - 29) > 1 ||
        !latest || latest.hidden || latest.clipped || latest.y < row.y || latest.y + latest.height > row.y + row.height)
        throw Error(`Latest message not at the bottom: ${diagnostic}`);
    },
    header() {
      if (!button || button.y < top - 1 || button.y + button.height > bottom)
        throw Error(`Earlier header is not fully readable: ${diagnostic}`);
      return button.y;
    },
  };
}

async function chat(id: string, mobile = false) {
  const app = await open(fixture, mobile
    ? { platform: "android", width: 390, height: 810, colorScheme: "dark", reducedMotion: true }
    : desktop);
  await app.waitFor(`id:bot-row-bot:${id}`);
  await app.press(`id:bot-row-bot:${id}`);
  await app.waitFor("id:bot-input");
  return app;
}

test("DS Bot: returning shows the previous page until the new read completes", async () => {
  const app = await chat("cached");
  await app.waitFor("text:Previous reply");
  await app.press("id:bot-row-bot:fill");
  await app.waitFor("text:Latest");
  await app.press("id:bot-row-bot:cached");
  await app.waitFor("text:Previous reply");
  expect(app.shows("text:Latest")).toBe(false);
  expect(app.shows("text:Syncing conversation…")).toBe(false);
  await app.press("id:release");
  await app.waitFor("text:Updated reply");
  expect(app.shows("text:Previous reply")).toBe(false);
});

test("DS Bot: fill from measured rows, keep the tail, resume on taller viewport", async () => {
  const app = await chat("fill");
  await app.waitFor("text:100,99,");
  await app.wait(300);
  expect(app.texts("id:trace")).toEqual(["100,99,"]);
  geometry(app, "initial").tail();
  geometry(app, "initial").offscreen();
  // Taller than all 20 existing rows even at List's initial estimate (140),
  // but not the 55 measured rows after loading the next page.
  await app.setViewport(desktop.width, 3200);
  await app.waitFor("text:100,99,81,");
  await app.wait(300);
  geometry(app, "taller").tail();
  geometry(app, "taller").offscreen();
  await app.setViewport(desktop.width, desktop.height);
  await app.wait(250);
  expect(app.texts("id:trace")).toEqual(["100,99,81,"]);
  geometry(app, "shrink").tail();
  geometry(app, "shrink").offscreen();
});

test("DS Bot: manual history scrolls with the list and preserves the reading anchor", async () => {
  const app = await chat("fill");
  await app.waitFor("text:100,99,");
  await app.scroll(list, -2000);
  await app.waitFor(`${list} >> ${earlier}`);
  const header = geometry(app, "at start").header();
  const anchor = app.layout("text:Line 82")!.y;
  await app.scroll(list, 24);
  const movement = anchor - app.layout("text:Line 82")!.y;
  const headerMovement = header - app.layout(earlier)!.y;
  if (movement < 15 || Math.abs(headerMovement - movement) >= 2)
    throw Error(`Header did not move with history: row=${movement}, button=${headerMovement}`);
  await app.scroll(list, -100);
  expect(Math.abs(geometry(app, "back at start").header() - header) < 2).toBe(true);
  await app.press(earlier);
  await app.waitFor("text:100,99,81,");
  await app.wait(300);
  expect(Math.abs(app.layout("text:Line 82")!.y - anchor) < 3).toBe(true);
  geometry(app, "after manual prepend").offscreen();
  await app.scroll(list, 5000);
  await app.waitFor("text:Latest");
  geometry(app, "return to end").tail();
  geometry(app, "return to end").offscreen();
});

test("DS Bot: empty head, invisible pages, overlap and top-aligned exhausted history", async () => {
  const app = await chat("empty", true);
  await app.waitFor("text:Oldest");
  expect(app.texts("id:trace")).toEqual(["100,90,80,79,"]);
  expect(app.count("text:Overlap")).toBe(1);
  expect(app.layout("text:Oldest")!.y - app.layout(list)!.y < 80).toBe(true);
  expect(app.shows(earlier)).toBe(false);
});

test("DS Bot: failure pauses even through head polling and resize; explicit retry resumes", async () => {
  const app = await chat("retry");
  await app.waitFor("text:History offline");
  await app.setViewport(desktop.width, 900);
  await app.wait(2100);
  expect(app.texts("id:trace")).toEqual(["100,"]);
  await app.press(earlier);
  await app.waitFor("text:Recovered");
  expect(app.texts("id:trace")).toEqual(["100,100,"]);
  expect(app.shows(earlier)).toBe(false);
});

test("DS Bot: repeated cursor with reordered fields cannot spin", async () => {
  const app = await chat("stalled");
  await app.waitFor("text:100,");
  await app.setViewport(desktop.width, 880);
  await app.wait(2100);
  expect(app.texts("id:trace")).toEqual(["100,"]);
  expect(app.shows(earlier)).toBe(true);
});

test("DS Bot: bound consecutive empty scans like EarlierParts and keep manual recovery", async () => {
  const app = await chat("scan");
  await app.waitFor("text:100,99,98,97,96,95,94,93,");
  await app.wait(500);
  expect(app.texts("id:trace")).toEqual(["100,99,98,97,96,95,94,93,"]);
  expect(app.shows(earlier)).toBe(true);
});

for (const change of ["device", "session"]) {
  test(`DS Bot: a late history page cannot cross a ${change} change`, async () => {
    const app = await chat("slow");
    await app.waitFor("text:100,");
    await app.setViewport(desktop.width, 940);
    expect(app.texts("id:trace")).toEqual(["100,"]);
    await app.press(`id:${change}`);
    if (change === "device") {
      await app.waitFor("id:bot-row-bot:slow");
      await app.press("id:bot-row-bot:slow");
    }
    await app.waitFor("text:New context");
    await app.press("id:release");
    await app.waitFor("text:Fresh history");
    await app.wait(250);
    expect(app.shows("text:Stale history")).toBe(false);
    expect(app.texts("id:trace")).toEqual(["100,100,"]);
  });
}

test("DS Bot: a search jump can page past a full viewport without a competing fill", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("id:bot-row-bot:search");
  await app.press("id:desktop-title-search");
  await app.type("id:bot-search", "Needle");
  await app.waitFor("id:bot-search >> text:Needle in history");
  await app.press("id:bot-search >> text:Needle in history");
  await app.waitFor(`${list} >> text:Needle in history`);
  await app.wait(400);
  expect(app.texts("id:trace")).toEqual(["100,60,"]);
  expect(app.shows("text:Needle in history")).toBe(true);
  expect(app.shows("text:Latest")).toBe(false);
});
