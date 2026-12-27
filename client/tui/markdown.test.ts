import { expect, open, test } from "nsh/test";

test("terminal: assistant Markdown keeps labels and renders a cut-off destination as inert text", async () => {
  const app = await open("./markdown.fixture.tsx", { width: 80 * 8, height: 20 * 16 });
  const frame = JSON.parse(new TextDecoder().decode(await app.screenshot()));
  const text = frame.rows
    .flat()
    .map((c: { symbol: string }) => c.symbol)
    .join("");
  expect(text).toContain("nul empty");
  expect(text).toContain("Incomplete link");
  expect(text).toContain("Open");
  expect(text.includes("%20")).toBe(false);
  expect(text.includes("C:/")).toBe(false);
  await app.press("text:Open");
  expect(app.openedUrls()).toEqual(["https://example.org/a(b)?x=" + "a".repeat(1300)]);
});
