import { expect, test } from "bun:test";
import { droppedImagePath } from "../../apps/tui/prompt/image-path";

test("single local terminal drops preserve literal paths and decode file URIs", () => {
  for (const [paste, expected] of [
    [String.raw`"C:\my shots\test.JPG"`, String.raw`C:\my shots\test.JPG`],
    [String.raw`D:\截图.png`, String.raw`D:\截图.png`],
    ["file:///C:/a%20b.png", "C:/a b.png"], ["file:///tmp/1%232.png", "/tmp/1#2.png"],
    [String.raw`/Users/me/screen\ shot.png `, "/Users/me/screen shot.png"],
    ["'~/Downloads/截图 01.webp'", "~/Downloads/截图 01.webp"], ["/tmp/a.gif", "/tmp/a.gif"],
  ]) expect(droppedImagePath(paste)).toBe(expected);
});

test("ambiguous or non-local terminal pastes never initiate image reads", () => {
  for (const input of ["", "message /tmp/photo.png", "./shot.jpg", "'broken.jpg", "//server/photo.png",
    "file://server/path.png", "file:////host/img.png", "file:///tmp/a.png?next=b.png", "file:///tmp/bad%GG.jpg",
    "file:///tmp/%00.png", "https://example.com/file.jpg", "a.png", "C:foo.png", "C:/a.png C:/b.jpg",
    "'/tmp/a.png' '/tmp/b.jpg'", "/tmp/a.png\n/tmp/b.jpg", "/tmp/x.txt", "~/test.svg", "a".repeat(4097)]) {
    expect(droppedImagePath(input)).toBeNull();
  }
});
