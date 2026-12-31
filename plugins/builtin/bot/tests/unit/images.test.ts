import { expect, test } from "bun:test";
import { botImages } from "../../shared/images";

const image = { sessionId: "session", path: "plot.png", botId: "atlas" };

test("workspace previews share one versioned read and revalidate on reuse", async () => {
  const calls: unknown[] = [];
  const replies = [
    {
      mime: "image/png",
      rev: "a",
      size: 3,
      bytes: "YQ==",
      nextOffset: 1,
      done: false,
      preview: true,
    },
    { mime: "image/png", rev: "a", bytes: "YmM=", done: true },
    { unchanged: true },
  ];
  const cache = botImages({
    async call<T>(endpoint: string, payload: unknown) {
      calls.push([endpoint, payload]);
      return replies.shift() as T;
    },
  });
  const pending = cache.get(image, true);
  expect(cache.get(image, true)).toBe(pending);
  const preview = await pending;
  expect(preview.src).toBe("data:image/png;base64,YWJj");
  expect(await cache.get(image, true)).toBe(preview);
  const body = { ...image, chunkable: true, preview: true };
  expect(calls).toEqual([
    ["markdown-image", body],
    ["markdown-image", { ...body, offset: 1, version: "a" }],
    ["markdown-image", { ...body, knownRev: "a" }],
  ]);
});

test("reject changed attachments, truncated reads and device switches", async () => {
  const file = { sessionId: "session", attachmentId: "upload" };
  const replies = [
    { data: "YQ==", rev: "a", nextOffset: 1, done: false },
    { data: "Yg==", rev: "b", done: true },
    { data: "YQ==", size: 3 },
    { data: "YQ==" },
  ];
  const cache = botImages({
    async call<T>(endpoint: string) {
      expect(endpoint).toBe("image");
      return replies.shift() as T;
    },
  });
  await expect(cache.get(file, false)).rejects.toThrow("Invalid image response");
  await expect(cache.get(file, false)).rejects.toThrow("Incomplete image");
  const stale = cache.get(file, false);
  cache.close();
  await expect(stale).rejects.toThrow("expired");
  await expect(cache.get(file, false)).rejects.toThrow();
});
