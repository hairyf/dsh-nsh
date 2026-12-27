import { expect, open, test } from "nsh/test";

const fixture = "./workspace-picker.fixture.tsx";
const desktop = { platform: "windows", width: 960, height: 680, reducedMotion: true } as const;
const sample = { name: "sample.txt", type: "text/plain", data: new Uint8Array([65]) };

test("tree opens directly once, without a picker; paired device never uses the local filesystem", async () => {
  const app = await open(fixture, desktop);
  await app.press("role:treeitem[README.md]");
  await app.waitFor("id:detail-crumb-1");
  expect(app.shows("id:detail-picker-dialog")).toBe(false);
  expect(app.texts()).toContain("files/list:/repo:,files/read:/repo:README.md");
  await app.press("id:remote");
  expect(app.shows("id:detail-crumb-1")).toBe(false);
  await app.press("id:detail-choose-file");
  await app.waitFor("id:detail-picker-retry");
  await app.press("id:detail-picker-retry");
  await app.press("id:detail-picker-cancel");
  expect(app.texts()).toContain("files/list:/repo:,files/read:/repo:README.md");
});

test("phone: workspace fallback keeps cwd pinned, opens a child, cancels and returns via breadcrumbs", async () => {
  const app = await open(fixture, { platform: "android", width: 390, height: 844, colorScheme: "dark", reducedMotion: true });
  await app.press("id:detail-choose-file");
  await app.waitFor("id:detail-picker-crumb-0");
  expect(app.shows("id:detail-picker-crumb-1")).toBe(false);
  await app.press("id:detail-picker-entry-0");
  await app.waitFor("id:detail-picker-crumb-1");
  await app.press("id:detail-picker-entry-0");
  for (const id of ["detail-picker-choose", "detail-picker-cancel", "detail-picker-entry-0"]) {
    const bounds = app.layout(`id:${id}`)!;
    expect(!bounds.clipped && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true);
  }
  await app.press("id:detail-picker-choose");
  await app.waitFor("id:detail-crumb-2");
  expect(app.texts().join(" ")).toContain("files/read:/repo:src/index.ts");
  await app.press("id:detail-choose-file");
  await app.waitFor("id:detail-picker-crumb-1");
  await app.press("id:detail-picker-crumb-0");
  await app.press("id:detail-picker-cancel");
  await app.waitFor("id:detail-crumb-2");
  await app.press("id:detail-crumb-1");
  await app.waitFor("role:treeitem[index.ts]");
});

test("composer uses byte picker once, keeps path-looking text as text and enforces remaining capacity", async () => {
  const app = await open("./attachments.fixture.tsx", { ...desktop, width: 1240, height: 820 });
  const input = "id:app-composer-input", path = "file:///repo/README.md";
  await app.waitFor(input);
  await app.paste(input, { text: path });
  await app.waitUntil(() => app.value(input) === path);
  app.onPick(() => null);
  const choose = async () => {
    await app.press("id:app-composer-plus");
    await app.press("text:选择文件");
  };
  await choose();
  expect(app.shows("id:draft-files")).toBe(false);
  expect(app.shows("id:file-picker-dialog")).toBe(false);
  app.onPick(() => [sample]);
  await choose();
  await app.waitFor("id:draft-file-0");
  await choose();
  await app.waitFor("id:draft-file-1");
  expect(app.picks().map(p => p.limit)).toEqual([4, 4, 3]);
  expect(app.picks().every(p => p.kind === "files" && p.multiple && p.maxSize === 5 * 1024 * 1024)).toBe(true);
  expect(app.value(input)).toBe(path);
});

for (const change of ["draft", "remote", "unmount"]) test(`late local attachment is discarded on ${change}`, async () => {
  const app = await open(fixture, desktop);
  app.onPick(() => [sample]);
  await app.press(`id:pick-${change}`);
  expect(app.picks().length).toBe(1);
  expect(app.shows("id:draft-files")).toBe(false);
  if (change !== "unmount") {
    await app.press("id:pick-bytes");
    await app.waitFor("id:draft-file-0");
    expect(app.shows("id:draft-file-1")).toBe(false);
  }
});

test("narrow desktop: an invalid attachment fails atomically; retry and four-file cap", async () => {
  const app = await open(fixture, { ...desktop, width: 480, colorScheme: "dark" });
  app.onPick(() => [sample, { ...sample, name: "empty.txt", data: new Uint8Array(0) }]);
  await app.press("id:pick-bytes");
  await app.waitFor("text:Up to 4 non-empty files, 5 MB each and 10 MB total.");
  expect(app.shows("id:draft-files")).toBe(false);
  app.onPick(() => [sample, sample, sample, sample]);
  await app.press("id:pick-bytes");
  await app.waitFor("id:draft-file-3");
  await app.press("id:pick-bytes");
  expect(app.picks().length).toBe(2);
  expect(app.shows("id:draft-file-4")).toBe(false);
});

test("mentions clear the local matches and never search the paired computer's cwd locally", async () => {
  const app = await open(fixture, { ...desktop, clock: {} });
  await app.press("id:mention");
  await app.waitFor("text:hit.ts");
  await app.press("id:remote");
  await app.press("id:mention");
  await app.clock!.runFor(150);
  expect(app.shows("text:hit.ts")).toBe(false);
  expect(app.texts().join(" ").split("files/search:").length).toBe(2);
});
