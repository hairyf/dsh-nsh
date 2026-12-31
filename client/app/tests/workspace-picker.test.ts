import { expect, open, test } from "nsh/test";

const fixture = "./workspace-picker.fixture.tsx";
const desktop = { platform: "windows", width: 960, height: 680, reducedMotion: true } as const;
const sample = { name: "sample.txt", type: "text/plain", data: new Uint8Array([65]) };

test("tree opens directly once, without a picker; paired device never uses the local filesystem", async () => {
  const app = await open(fixture, desktop);
  await app.press("role:treeitem[README.md]");
  await app.waitFor("id:detail-crumb-1");
  expect(app.shows("id:detail-picker-dialog")).toBe(false);
  expect(app.texts()).toContain("files/list:/repo:,files/preview:/repo:README.md");
  await app.press("id:remote");
  expect(app.shows("id:detail-crumb-1")).toBe(false);
  await app.press("id:detail-choose-file");
  await app.waitFor("id:detail-picker-retry");
  await app.press("id:detail-picker-retry");
  await app.press("id:detail-picker-cancel");
  expect(app.texts()).toContain("files/list:/repo:,files/preview:/repo:README.md");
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
  expect(app.texts().join(" ")).toContain("files/preview:/repo:src/index.ts");
  await app.press("id:detail-choose-file");
  await app.waitFor("id:detail-picker-crumb-1");
  await app.press("id:detail-picker-crumb-0");
  await app.press("id:detail-picker-cancel");
  await app.waitFor("id:detail-crumb-2");
  await app.press("id:detail-crumb-1");
  await app.waitFor("role:treeitem[index.ts]");
});

for (const [width, colorScheme] of [[1240, "light"], [480, "dark"]] as const)
  test(`drop local files on the transcript and composer without sending at width ${width}`, async () => {
    const app = await open("./attachments.fixture.tsx", { ...desktop, width, height: 820, colorScheme });
    const input = "id:app-composer-input";
    const image = new URL("./sunset.test.png", import.meta.url).href;
    const document = new URL("./workspace-picker.test.ts", import.meta.url).href;
    await app.waitFor(input);
    await app.type(input, "draft");
    await app.dropFiles("id:app-message-list", [image, document]);
    await app.waitFor("id:draft-thumbnail-0");
    await app.waitFor("id:draft-file-1 >> text:workspace-picker.test.ts");
    await app.dropFiles(input, [document]);
    await app.waitFor("id:draft-file-2");
    expect(app.value(input)).toBe("draft");
    await app.dropFiles(input, [image, document]);
    const limit = "text:最多 4 个附件，每个不超过 5 MB，合计不超过 10 MB，不能是空文件。";
    await app.waitFor(limit);
    expect(app.shows("id:draft-file-3")).toBe(false);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows(limit));
    await app.dropFiles(input, [image]);
    await app.waitFor("id:draft-thumbnail-3");
    expect(app.value(input)).toBe("draft");
  });

test("an in-memory DOCX drop is discarded on device change and can be retried", async () => {
  const app = await open(fixture, desktop);
  await app.press("id:drop-remote");
  expect(app.shows("id:draft-files")).toBe(false);
  await app.press("id:drop-document");
  await app.waitFor("id:draft-file-0 >> text:报告 1.docx");
  expect(app.shows("id:draft-file-1")).toBe(false);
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
  await app.waitFor("text:src,README.md");
  await app.press("id:remote");
  await app.press("id:mention");
  await app.clock!.runFor(150);
  expect(app.shows("text:src,README.md")).toBe(false);
  expect(app.texts().join(" ").split("files/list:").length).toBe(3);
});
