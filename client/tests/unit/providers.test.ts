import { expect, test } from "bun:test";
import { chatModel, credentialUnknown, mergeModels, readHeaders } from "../../shared/providers";

test("provider checks keep legacy and model-bank non-chat models out of chat", () => {
  expect(chatModel({ id: "text" })).toBe(true);
  expect(chatModel({ id: "mixed", input: ["image", "text", "audio"] })).toBe(true);
  expect(chatModel({ id: "speech", input: ["audio"] })).toBe(false);
  expect(chatModel({ id: "speech", inputModalities: ["audio"] })).toBe(false);
  expect(chatModel({ id: "asr", type: "asr", input: ["text"] })).toBe(false);
  expect(chatModel({ id: "embed", type: "embedding", input: ["text"] })).toBe(false);
});

test("a saved key reference with no credential response has unknown status", () => {
  const route = { id: "google", enabled: false, baseURL: "", protocol: "", models: [] };
  expect(credentialUnknown(route)).toBe(false);
  expect(credentialUnknown({ ...route, apiKeyEnv: "FAKE" })).toBe(true);
  expect(credentialUnknown({ ...route, apiKeyEnv: "FAKE", hasApiKey: false })).toBe(false);
});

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
