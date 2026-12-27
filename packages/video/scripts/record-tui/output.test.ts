import { expect, test } from "bun:test";
import { childOutput } from "./output";

test("nested ConPTY never subscribes or resets host focus and Win32 input modes", () => {
  const screen = "\x1b[?25l\x1b[4;2H█\x1b[2m█▀▀▄▄\x1b[?25h";
  const bytes = Buffer.from(
    `\x1b[?9001h\x1b[?1004h\x1b]0;private\x07${screen}\x1b[?1004l\x1b[?9001l`,
  );
  for (let cut = 0; cut <= bytes.length; cut++) {
    const decode = childOutput();
    expect(decode(bytes.subarray(0, cut)) + decode(bytes.subarray(cut))).toBe(screen);
  }
  const decode = childOutput();
  expect(Array.from(bytes, (byte) => decode(Uint8Array.of(byte))).join("")).toBe(screen);
});

test("other VT sequences, text, and focus-like payloads are not filtered", () => {
  const output = "1004h\x1b[?1049h\x1b[?1006h\x1b[I\x1b[O\x1b[?1049l";
  expect(childOutput()(Buffer.from(output))).toBe(output);
});
