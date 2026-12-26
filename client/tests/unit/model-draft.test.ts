import { expect, test } from "bun:test";
import {
  changeLevel,
  formatCapacity,
  levels,
  modelErrors,
  nextLevel,
  parseCapacity,
  reasoningError,
  withInputs,
} from "../../app/features/providers/model-draft";

test("capacity shorthand is decimal and only positive whole token counts pass", () => {
  expect(parseCapacity("  ")).toBeUndefined();
  expect(parseCapacity("2.3m")).toBe(2300000);
  expect(formatCapacity(parseCapacity("256000"))).toBe("256K");
  expect(formatCapacity(parseCapacity("1000k"))).toBe("1M");
  for (const text of ["0", "-3", ".5", "1.2", "1e4", "1 KB", "2.0001K"]) {
    expect(modelErrors({ id: "m", maxTokens: parseCapacity(text) }, []).maxTokens).toBe(true);
  }
});
test("IDs compare trimmed, omitted fields inherit, empty stored names fail", () => {
  expect(modelErrors({ id: "   " }, []).id).toBe("required");
  expect(modelErrors({ id: " x" }, ["x "]).id).toBe("duplicate");
  expect(modelErrors({ id: "x", name: "" }, []).name).toBe(true);
  expect(Object.values(modelErrors({ id: "x" }, [])).some(Boolean)).toBe(false);
});
test("only native text-only overrides drop image limits", () => {
  const row = { id: "x", enabled: false, imagePixelBudget: 1, imageTargetBytes: 2 };
  expect(withInputs(row, true, ["text"])).toEqual({
    id: "x",
    enabled: false,
    inputModalities: ["text"],
  });
  expect(withInputs(row, false, ["text"])).toEqual({ ...row, input: ["text"] });
});
test("effort levels escalate then wrap; custom spellings never cross Off", () => {
  expect(nextLevel(levels, ["low", "medium", "high"])).toBe("xhigh");
  expect(nextLevel(levels, ["max"])).toBe("off");
  expect(nextLevel(levels, levels)).toBeUndefined();
  expect(changeLevel(["low", "custom"], "medium", false)).toEqual(["medium", "custom"]);
  expect(changeLevel(["high", "custom"], "off", false)).toEqual(["off", null]);
  expect(changeLevel(["high", "custom"], "low", true)).toEqual(["low", "low"]);
});
test("Gemini requires exact levels, other routes require a thinking level", () => {
  expect(reasoningError([["off", null]], true)).toBe("fixed");
  expect(reasoningError([["high", "other"]], true)).toBe("fixed");
  expect(reasoningError([["off", null]], false)).toBe("missing");
  expect(reasoningError([["high", ""]], false)).toBe("value");
  expect(
    reasoningError(
      [
        ["high", "other"],
        ["off", null],
      ],
      false,
    ),
  ).toBeUndefined();
});
