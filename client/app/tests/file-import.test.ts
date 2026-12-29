import { expect, open, test } from "nsh/test";

const fixture = "./file-import.fixture.tsx";
const desktop = { platform: "windows", width: 1024, height: 740, reducedMotion: true } as const;
const prompt = "id:sidebar-prompt-input";

for (const [width, colorScheme] of [[1024, "light"], [460, "dark"]] as const) {
  test("dropping files into a folder, on a sibling and in blank space at " + width, async () => {
    const app = await open(fixture, { ...desktop, width, colorScheme });
    await app.waitFor("id:file-row-src");
    await app.dropFiles("id:file-row-src", ["file:///My%20Folder", "file:///note.txt"]);
    await app.waitFor("text:Imported 2 items");
    await app.waitFor("id:file-row-src/My Folder");
    await app.dropFiles("id:file-row-src/note.txt", ["file:///missing", "file:///test.md"]);
    await app.waitFor("text:/missing · Missing file");
    await app.waitFor("id:file-row-src/test.md");
    await app.dropFiles("id:file-tree-drop", ["file:///root.md"]);
    await app.waitFor("id:file-row-root.md");
    await app.press("id:remote");
    expect(app.shows("id:file-tree-drop")).toBe(false);
  });
}

test("the root, folder and file menus create, retry, copy, rename and confirm deletion", async () => {
  const app = await open(fixture, { ...desktop, width: 1440, height: 900,
    modules: { nsh: { "Clipboard.readFiles": () => { throw Error("Clipboard unavailable"); } } },
  });
  await app.waitFor("id:file-row-src");
  await app.rightClick("id:file-tree-drop");
  await app.waitFor("id:folder-create");
  expect(app.shows("id:file-delete")).toBe(false);
  await app.press("id:folder-create");
  await app.type(prompt, "src");
  await app.press("role:button[Create]");
  await app.waitFor("text:A file or folder with this name already exists.");
  await app.clear(prompt);
  await app.type(prompt, "docs");
  await app.press("role:button[Create]");
  await app.waitFor("id:file-row-docs");

  await app.rightClick("id:file-row-src");
  await app.press("id:file-create");
  await app.type(prompt, "notes.md");
  await app.press("role:button[Create]");
  await app.waitFor("id:file-row-src/notes.md");
  await app.rightClick("id:file-row-src/notes.md");
  await app.press("id:file-copy");
  await app.press("id:file-row-src/notes.md");
  await app.waitFor("id:detail-crumb-2 >> text:notes.md");
  await app.press("id:detail-crumb-0");
  await app.waitFor("id:file-row-docs");
  await app.rightClick("id:file-row-docs");
  await app.press("id:file-paste");
  await app.waitFor("id:file-row-docs/notes.md");
  if (!app.shows("id:file-row-src/notes.md")) await app.press("role:treeitem[src]");
  await app.waitFor("id:file-row-src/notes.md");

  await app.press("id:file-row-docs/notes.md");
  await app.waitFor("id:detail-crumb-2 >> text:notes.md");
  await app.rightClick("id:file-row-docs/notes.md");
  await app.press("id:file-rename");
  await app.waitFor(prompt);
  expect(app.value(prompt)).toBe("notes.md");
  await app.clear(prompt);
  await app.type(prompt, "renamed.md");
  await app.press("role:button[Rename]");
  const renamed = "id:file-row-docs/renamed.md";
  await app.waitFor(renamed);
  await app.waitFor("id:detail-crumb-2 >> text:renamed.md");
  await app.rightClick(renamed);
  await app.press("id:file-delete");
  await app.press("role:button[Cancel]");
  expect(app.shows(renamed)).toBe(true);
  await app.rightClick(renamed);
  await app.press("id:file-delete");
  await app.press("role:button[Delete]");
  await app.waitFor(renamed, { state: "gone" });
  await app.waitFor("id:detail-crumb-2", { state: "gone" });
  await app.waitFor("id:file-row-docs");
  expect(app.shows(renamed)).toBe(false);
});

test("pasting a native clipboard file on a file uses the parent directory", async () => {
  const app = await open(fixture, { ...desktop, width: 460, colorScheme: "dark",
    modules: { nsh: { "Clipboard.readFiles": () => ["file:///C:/Documents/my%20notes.md"] } },
  });
  await app.press("role:treeitem[src]");
  await app.waitFor("id:file-row-src/old.ts");
  await app.rightClick("id:file-row-src/old.ts");
  await app.press("id:file-paste");
  await app.waitFor("id:file-row-src/my notes.md");
});
