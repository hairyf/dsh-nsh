import { expect, test } from "bun:test";
import { withUploads, validateUploads, uploadName } from "../../shared/uploads";
import { botApi } from "../../shared/api";
import type { DraftImage } from "../../../../../client/shared/prompt-images";
const file: DraftImage = {
  kind: "file",
  name: "report.txt",
  size: 3,
  mediaType: "text/plain",
  data: btoa("abc"),
};
const photo: DraftImage = { name: "note.png", size: 4, mediaType: "image/png", data: btoa("abcd") };
const chunkSize = 256 * 1024;
const large = "ABCDEFGHIJ".repeat(53000);
const document = { ...file, size: large.length, data: btoa(large) };
const transfer = (items: DraftImage[], controller = new AbortController()) => ({
  items,
  signal: controller.signal,
  ready: () => {},
});
const neverSend = async () => {
  throw Error("Unexpected send");
};
test("Bot enforces the shared composer budget and narrower device limits", () => {
  expect(() => validateUploads([file, { ...file, size: 6 * 1024 * 1024 }])).toThrow(
    "image/too-large",
  );
  expect(() => validateUploads([file, file, file, file, file])).toThrow("image/count");
  expect(() => validateUploads([photo, photo], { maxMessageImageBytes: 6 })).toThrow("image/total");
  expect(() => validateUploads([file, photo], { maxBatchBytes: 6 })).toThrow("image/total");
  expect(() => validateUploads([photo, photo], { maxImagesPerMessage: 1 })).toThrow("image/count");
  expect(() => validateUploads([photo], { mediaTypes: ["image/jpeg"] })).toThrow(
    "image/unsupported",
  );
  expect(uploadName({ ...file, name: "a".repeat(300) + ".txt" })).toBe("a".repeat(251) + ".txt");
});
test("Bot uploads exact bytes at non-aligned offsets, recovers a conflict and separates images and files", async () => {
  let bytes = "",
    conflict = true;
  const api = botApi({
    deviceScope: () => "device",
    requestAsync: async (
      _action: string,
      { body }: { body: { endpoint: string; payload: Record<string, string> } },
    ) => {
      const { endpoint, payload: p } = body;
      if (endpoint === "stage-upload-start") {
        if (p.kind === "image") return { ok: true, value: { id: "img", size: 4 } };
        bytes = atob(p.data);
        expect(bytes.length).toBe(chunkSize);
        return {
          ok: true,
          value: { uploadId: "upload", offset: bytes.length, chunkBytes: chunkSize },
        };
      }
      if (endpoint === "stage-upload-chunk") {
        expect(Number(p.offset)).toBe(bytes.length);
        if (conflict) {
          conflict = false;
          return {
            ok: false,
            error: {
              code: "bot/conflict",
              message: "retry",
              details: { expectedOffset: bytes.length },
            },
          };
        }
        bytes += atob(p.data);
        if (p.final)
          return {
            ok: true,
            value: { done: true, id: "doc", size: bytes.length, offset: bytes.length },
          };
        return { ok: true, value: { done: false, offset: bytes.length } };
      }
      expect(endpoint).toBe("send");
      expect(p).toEqual({
        requestId: "req",
        sessionId: "chat",
        text: "",
        images: ["img"],
        files: ["doc"],
      });
      return { ok: true, value: true };
    },
  } as unknown as Parameters<typeof botApi>[0]);
  await api.send("chat", "", "req", transfer([photo, document]));
  expect(bytes).toBe(large);
  expect(conflict).toBe(false);
});
test("Cancel frees completed stages and an in-flight chunk, including its late completion", async () => {
  const late = Promise.withResolvers<unknown>(),
    started = Promise.withResolvers<void>();
  const controller = new AbortController();
  const cleanup: unknown[] = [];
  let count = 0;
  const sent = withUploads(
    async (endpoint, body) => {
      if (endpoint === "stage-upload-abort") {
        cleanup.push(body);
        return true;
      }
      if (endpoint === "stage-upload-start")
        return ++count === 1 ? { id: "one" } : { uploadId: "second", offset: chunkSize };
      started.resolve();
      return late.promise;
    },
    transfer([file, document], controller),
    () => true,
    neverSend,
  );
  await started.promise;
  controller.abort();
  await expect(sent).rejects.toThrow("Upload canceled");
  expect(cleanup).toContainEqual({ id: "one" });
  expect(cleanup).toContainEqual({ uploadId: "second" });
  late.resolve({ id: "late" });
  await Bun.sleep(0);
  expect(cleanup).toContainEqual({ id: "late" });
});
test("Switching devices never forwards bytes or cleanup to the new host", async () => {
  let valid = true;
  const calls: string[] = [];
  await expect(
    withUploads(
      async (endpoint) => {
        calls.push(endpoint);
        valid = false;
        return { id: "first" };
      },
      transfer([file, photo]),
      () => valid,
      neverSend,
    ),
  ).rejects.toThrow("Upload canceled");
  expect(calls).toEqual(["stage-upload-start"]);
});
test("Invalid offset aborts an incomplete transfer instead of resending indefinitely", async () => {
  const calls: string[] = [];
  await expect(
    withUploads(
      async (endpoint) => {
        calls.push(endpoint);
        return { uploadId: "one", offset: chunkSize };
      },
      transfer([document]),
      () => true,
      neverSend,
    ),
  ).rejects.toThrow("Invalid DS Bot upload response");
  expect(calls).toEqual(["stage-upload-start", "stage-upload-chunk", "stage-upload-abort"]);
});
test("Only older hosts missing chunk support use the legacy staging route", async () => {
  const calls: string[] = [];
  await withUploads(
    async (endpoint) => {
      calls.push(endpoint);
      if (endpoint === "stage-upload-start")
        throw Object.assign(Error("unavailable"), { code: "bot/not-found" });
      return { id: "old" };
    },
    transfer([file]),
    () => true,
    async (ids) => {
      expect(ids.files).toEqual(["old"]);
    },
  );
  expect(calls).toEqual(["stage-upload-start", "stage-file"]);
});
