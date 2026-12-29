import { expect, open, test } from "nsh/test";

const fixture = "./attachments.fixture.tsx";
const input = "id:app-composer-input";
const folder = new URL("./", import.meta.url).href;
const source = new URL("./chat-drop.test.ts", import.meta.url).href;

for (const [width, colorScheme] of [[1440, "light"], [480, "dark"]] as const) {
  test("drop a folder and a document together, open the draft and remove both at " + width, async () => {
    const app = await open(fixture, { width, height: 820, colorScheme, platform: "windows", reducedMotion: true });
    await app.waitFor(input);
    await app.type(input, "Review");
    await app.dropFiles("id:app-message-list", [folder, source]);
    await app.waitFor("id:draft-folder-0 >> text:tests");
    await app.press("id:draft-preview-1");
    await app.waitFor("id:detail-files >> label:chat-drop.test.ts");
    if (width < 600) await app.press("id:workspace-close");
    await app.press("id:draft-remove-0");
    await app.waitFor("id:draft-preview-0");
    await app.press("id:draft-remove-0");
    await app.waitFor("id:draft-files", { state: "gone" });
    await app.dropFiles(input, [folder]);
    await app.waitFor("id:draft-folder-0");
    expect(app.value(input)).toBe("Review");
  });
}

test("web links dropped from a browser stay in the editor", async () => {
  const app = await open(fixture, { width: 1200, height: 800, platform: "windows", reducedMotion: true });
  const link = "https://example.com/report.pdf";
  await app.waitFor(input);
  await app.dropFiles("id:app-message-list", [link]);
  expect(app.value(input)).toBe("");
  await app.dropFiles(input, [link]);
  await app.waitUntil(() => app.value(input) === link);
  expect(app.shows("id:draft-files")).toBe(false);
});
