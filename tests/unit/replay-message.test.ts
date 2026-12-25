import { expect, test } from "bun:test";
import { sharedMessageText } from "../../shared/replay-message";

const live = Object.freeze({ id: "msg-1", seq: 1, role: "assistant" as const, versionIndex: 1, text: "token=original" });
const replay = { sessionId: "s", items: [{ ...live, text: "token=••••••" }] };

test("share selects the replay version without changing original text", () => {
  expect(sharedMessageText(replay, "s", live)).toBe("token=••••••");
  expect(live.text).toBe("token=original");
});

test("missing, mismatched and empty entries never fall back to raw messages", () => {
  expect(sharedMessageText(replay, "other", live)).toBeNull();
  for (const change of [{ id: "other" }, { seq: 2 }, { role: "user" as const }, { versionIndex: 0 }, { text: " " }]) {
    expect(sharedMessageText({ sessionId: "s", items: [{ ...live, ...change }] }, "s", live)).toBeNull();
  }
  expect(sharedMessageText({ sessionId: "s", items: [] }, "s", live)).toBeNull();
});
