import { expect, open, test } from "nsh/test";

const fixture = "./detail-panel.fixture.tsx";
const desktop = { platform: "linux", width: 1040, height: 720, host: { params: { mentions: true } } } as const;
const input = "id:app-composer-input";

function expectCentered(app: Awaited<ReturnType<typeof open>>) {
  const row = app.layout("id:mention-selected")!;
  const detail = app.layout("id:mention-selected >> id:mention-detail")!;
  expect(Math.abs(row.y + row.height / 2 - detail.y - detail.height / 2) < 2).toBe(true);
  expect(detail.x + detail.width <= row.x + row.width + 1).toBe(true);
}

test("@ navigates folders, cycles matches and inserts the selected file without sending", async () => {
  const app = await open(fixture, desktop);
  await app.type(input, "see @");
  await app.waitFor("id:mention-selected >> text:my dir");
  await app.keyboard.press("down");
  await app.waitFor("id:mention-selected >> text:greeting.txt");
  await app.keyboard.press("up");
  await app.keyboard.press("up");
  await app.waitFor("id:mention-selected >> text:Special]\\title");
  expectCentered(app);
  await app.keyboard.press("down");
  await app.keyboard.press("tab");
  const directory = "id:mention-selected >> text:very-long-directory-name-for-a-narrow-window";
  await app.waitFor(directory);
  expectCentered(app);
  await app.keyboard.press("down");
  await app.waitFor("id:mention-selected >> text:child.ts");
  expectCentered(app);
  await app.keyboard.press("left");
  await app.waitFor("id:mention-selected >> text:my dir");
  await app.keyboard.press("tab");
  await app.waitFor(directory);
  await app.keyboard.press("down");
  await app.waitFor("id:mention-selected >> text:child.ts");
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:app-slash-palette"));
  expect(app.value(input)).toBe('see @"my dir/child.ts" ');
});

test("@ escapes a session label, excludes the active session and dismisses with Escape", async () => {
  const app = await open(fixture, desktop);
  await app.type(input, "@Special");
  await app.waitFor("id:mention-selected");
  await app.keyboard.press("tab");
  expect(app.value(input)).toBe("@[Special\\]\\\\title](dsh-session:IuWOhuWPsi_wn5iAIg) ");
  await app.type(input, "@");
  await app.waitFor("id:mention-selected >> text:my dir");
  expect(app.shows("id:app-slash-palette >> text:Active chat")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:app-slash-palette"));
  expect(app.value(input)?.endsWith("@")).toBe(true);
});
