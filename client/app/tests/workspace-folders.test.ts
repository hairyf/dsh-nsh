import { expect, open, test } from "nsh/test";

test("import from DSH is available on the local desktop only", async () => {
  const app = await open("./workspace-folders.fixture.tsx", {
    platform: "windows",
    width: 880,
    height: 740,
    reducedMotion: true,
  });
  await app.press("id:open");
  await app.waitFor("id:wc-import-dsh");
  await app.press("id:wc-import-dsh");
  expect(app.texts("id:workspace-overlay")).toEqual(["workspace-import"]);
  await app.press("id:remote");
  await app.press("id:open");
  await app.waitFor("id:wc-add-folder");
  expect(app.shows("id:wc-import-dsh")).toBe(false);
});

test("a new local project refuses duplicate names and retries registration without repeating mkdir", async () => {
  const app = await open("./workspace-folders.fixture.tsx", { platform: "windows", width: 900, height: 820, reducedMotion: true });
  await app.press("id:open");
  await app.waitFor("id:wc-project-name");
  await app.type("id:wc-project-name", "existing");
  await app.press("id:wc-local-confirm");
  await app.waitFor("text:This project already exists. Choose another name or open the existing folder.");
  await app.clear("id:wc-project-name");
  await app.type("id:wc-project-name", "demo");
  await app.press("id:wc-local-confirm");
  await app.waitFor("text:Retry");
  await app.waitFor("id:wc-local-/home/dev/DSH/Projects/demo");
  await app.press("id:wc-local-confirm");
  await app.waitFor("text:Opened /home/dev/DSH/Projects/demo");
});

for (const [width, colorScheme] of [[360, "dark"], [880, "light"]] as const) {
  test(`edit workspace ${width}: cancel and then save the new main folder`, async () => {
    const app = await open("./workspace-folders.fixture.tsx", {
      platform: width === 360 ? "android" : "windows",
      width,
      height: 820,
      reducedMotion: true,
      colorScheme,
    });
    await app.press("id:edit");
    await app.waitFor("text:Make main");
    expect(app.layout("id:edit-project")!.width <= width).toBe(true);
    await app.press("text:Make main");
    await app.press("text:Cancel");
    await app.waitFor("id:edit-project", { state: "gone" });
    await app.press("id:edit");
    await app.press("text:Make main");
    await app.press("id:save-project");
    await app.waitFor("text:/^[/]work[|][/]projects$/");
    expect(app.shows("id:edit-project")).toBe(false);
  });

  test(`project ${width}: choose folders, cancel, add children and change Git target`, async () => {
    const app = await open("./workspace-folders.fixture.tsx", { platform: "android", width, height: 820, reducedMotion: true, colorScheme });
    await app.press("id:open");
    expect(app.shows("id:wc-import-dsh")).toBe(false);
    const aligned = () => {
      const field = app.layout("id:wc-field-caption")!, menu = app.layout("id:wc-format-caption")!;
      expect(Math.abs(field.y + field.height / 2 - menu.y - menu.height / 2) <= 1).toBe(true);
    };
    aligned();
    const last = app.layout("id:wc-add-subfolders")!, confirm = app.layout("id:wc-local-confirm")!;
    expect(Math.abs(last.x + last.width - confirm.x - confirm.width) < 2).toBe(true);
    await app.press("id:wc-add-folder");
    await app.waitFor("id:file-picker-toggle-0");
    await app.press("id:file-picker-toggle-0");
    await app.press("id:file-picker-choose");
    await app.waitFor("id:wc-local-/projects/alpha");
    await app.press("id:wc-add-folder");
    await app.keyboard.press("escape");
    await app.waitFor("id:file-picker-dialog", { state: "gone" });
    await app.press("id:wc-add-subfolders");
    await app.waitFor("id:file-picker-entry-0");
    await app.press("id:file-picker-choose");
    await app.waitFor("id:wc-local-/projects/beta");
    expect(app.shows("text:Add (2)")).toBe(true);
    await app.press("id:wc-tab-remote");
    aligned();
    await app.type("id:wc-remote-url-input", "https://example.org/demo.git");
    await app.press("id:wc-remote-add");
    await app.press("label:Clone directory");
    await app.waitFor("id:file-picker-toggle-0");
    await app.press("id:file-picker-toggle-0");
    await app.press("id:file-picker-choose");
    await app.waitFor("text:/^[/]work[/]demo$/");
    await app.press("label:Choose clone directory");
    await app.press("id:file-picker-cancel");
    await app.waitFor("text:/^[/]work[/]demo$/");
  });
}

test("project: paired computer does not read children on the client", async () => {
  const app = await open("./workspace-folders.fixture.tsx", { platform: "windows", width: 900, height: 820, reducedMotion: true });
  await app.press("id:remote");
  await app.press("id:open");
  await app.press("id:wc-add-subfolders");
  await app.waitFor("id:file-picker-toggle-0");
  await app.press("id:file-picker-toggle-0");
  await app.press("id:file-picker-choose");
  await app.waitFor("text:Could not list subfolders in this directory.");
  await app.press("label:Cancel");
  await app.waitFor("text:requests: 0");
});
