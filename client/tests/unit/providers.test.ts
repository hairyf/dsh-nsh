import { expect, test } from "bun:test";
import { mergeModels, readHeaders } from "../../shared/providers";

test("discovery preserves disabled models, manual entries and unknown model settings", () => {
  const existing = [{ id: "vendor/model", enabled: false, extra: 1 }, { id: "manual" }];
  expect(mergeModels(existing, [{ id: "vendor/model" }, { id: " extra " }, { id: "extra" }, { id: " " }])).toEqual([...existing, { id: "extra", enabled: false }]);
  expect(existing.length).toBe(2);
});

test("headers distinguish a saved value from a missing value and reject duplicate names", () => {
  const h = { key: 1, name: "X-Example", value: "" };
  expect(readHeaders([h])).toBeNull();
  expect(readHeaders([{ ...h, saved: h.name }])).toEqual({ "X-Example": "" });
  expect(readHeaders([{ ...h, saved: "X-Other" }])).toBeNull();
  expect(readHeaders([{ ...h, value: "a\nb" }])).toBeNull();
  expect(readHeaders([{ ...h, value: "one" }, { ...h, name: "x-example", value: "two" }])).toBeNull();
});
