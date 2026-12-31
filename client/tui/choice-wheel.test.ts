import { expect, open, test } from "nsh/test";
import { choiceWheel } from "./ui/choice-wheel";

const size = { width: 80 * 8, height: 35 * 16 };

test("terminal: slash wheel moves the actual window and Tab completes the keyboard selection", async () => {
  const app = await open("./workspace-mention.fixture.tsx", size);
  const input = "id:tui-composer-input";
  const menu = "id:tui-slash-palette";
  await app.waitFor(input);
  await app.type(input, "/");
  await app.waitFor(menu);
  const selected = () =>
    app
      .texts()
      .find((text) => text.startsWith("› "))
      ?.split(" ")[1];
  const first = selected();
  expect(first?.startsWith("/")).toBe(true);
  // The TUI agent translates scroll points to MouseKind::Wheel events.
  await app.scroll("id:prompt-scroll", -48);
  expect(selected()).toBe(first);
  await app.scroll("id:prompt-scroll", 144);
  expect(
    app
      .texts()
      .find((text) => text.includes("↑↓"))
      ?.split("/")[0],
  ).toBe("10");
  expect(app.texts().some((text) => text === "  " + first)).toBe(false);
  await app.scroll("id:prompt-scroll", -48);
  await app.keyboard.press("down");
  expect(
    app
      .texts()
      .find((text) => text.includes("↑↓"))
      ?.split("/")[0],
  ).toBe("8");
  const next = selected();
  expect(next?.startsWith("/")).toBe(true);
  expect(next === first).toBe(false);
  expect(app.value(input)).toBe("/");
  await app.keyboard.press("tab");
  expect(app.value(input)).toBe(next + " ");
});

test("terminal: fractional trackpad steps accumulate and scroll stops at both ends", () => {
  let index = 0;
  const scroll = choiceWheel(
    () => index,
    () => 3,
    (next) => {
      index = next;
    },
  );
  const move = (y: number) => scroll({ delta: { x: 0, y }, deltaMode: "points" });
  move(6);
  expect(index).toBe(0);
  move(10);
  expect(index).toBe(1);
  move(500);
  expect(index).toBe(2);
  move(-500);
  expect(index).toBe(0);
});
