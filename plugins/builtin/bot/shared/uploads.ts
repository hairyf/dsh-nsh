// DS Bot a6b1ddc mobile/src/team/upload.ts and host/staged-uploads.js, Apache-2.0.
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH bridges JSON over dsh/http.
import { validateAttachments, type DraftImage } from "../../../../client/shared/prompt-images";
import type { JsonValue } from "../../../../client/shared/contracts/models";
import type { TeamState } from "../notice/connection";

const chunkSize = 256 * 1024;
const legacyLimit = Math.floor(2.8 * 1024 * 1024);
type Stage = {
  uploadId?: string;
  id?: string;
  offset?: number;
  size?: number;
  chunkBytes?: number;
  done?: boolean;
};
type Call = (endpoint: string, payload: JsonValue) => Promise<unknown>;
export type Transfer = { items: DraftImage[]; signal: AbortSignal; ready(): void };
export function validateUploads(files: readonly DraftImage[], limits?: TeamState["imageLimits"]) {
  validateAttachments(files);
  if (!limits) return;
  let count = 0,
    images = 0,
    total = 0;
  for (const file of files) {
    if (file.directory) continue;
    total += file.size;
    if (file.kind === "file") {
      if (file.size > (limits.maxFileBytes ?? Infinity)) throw Error("image/too-large");
      continue;
    }
    if (limits.mediaTypes?.length && !limits.mediaTypes.includes(file.mediaType))
      throw Error("image/unsupported");
    if (file.size > (limits.maxImageBytes ?? Infinity)) throw Error("image/too-large");
    images += file.size;
    count++;
  }
  if (count > (limits.maxImagesPerMessage ?? Infinity)) throw Error("image/count");
  if (
    images > (limits.maxMessageImageBytes ?? Infinity) ||
    total > (limits.maxBatchBytes ?? Infinity)
  )
    throw Error("image/total");
}

export function uploadName(file: DraftImage) {
  const base = (file.name ?? "")
    .split(/[\\/]/)
    .at(-1)!
    .replace(/\p{Cc}/gu, "")
    .trim();
  if (!base || base === "." || base === "..")
    return file.kind === "file" ? "upload.bin" : "image." + file.mediaType.slice(6);
  if (base.length <= 255) return base;
  const dot = base.lastIndexOf(".");
  const suffix = dot > 0 && base.length - dot < 255 ? base.slice(dot) : "";
  return base.slice(0, 255 - suffix.length) + suffix;
}

// Slice the encoded draft in complete base64 groups. Only decode one chunk in memory.
function slice(data: string, start: number, end: number) {
  const part = data.slice(Math.floor(start / 3) * 4, Math.ceil(end / 3) * 4);
  if (start % 3 === 0 && end % 3 === 0) return part;
  const skip = start % 3;
  return btoa(atob(part).slice(skip, skip + end - start));
}
function check(condition: unknown): asserts condition {
  if (!condition) throw Error("Invalid DS Bot upload response");
}
export async function withUploads(
  call: Call,
  transfer: Transfer,
  sameDevice: () => boolean,
  send: (ids: { images: string[]; files: string[] }) => Promise<void>,
) {
  const { items, signal } = transfer;
  validateAttachments(items);
  const ids: { images: string[]; files: string[] } = { images: [], files: [] };
  const pending = new Set<string>();
  const staged = new Set<string>();
  const discard = (target: JsonValue) => {
    if (sameDevice()) void call("stage-upload-abort", target).catch(() => {});
  };
  const cancel = () => {
    for (const uploadId of pending) discard({ uploadId });
    for (const id of staged) discard({ id });
    pending.clear();
    staged.clear();
  };
  const guard = () => {
    if (signal.aborted || !sameDevice()) throw Error("Upload canceled");
  };
  async function request(endpoint: string, payload: JsonValue) {
    guard();
    const reply = call(endpoint, payload);
    return new Promise<Stage>((resolve, reject) => {
      const abort = () => reject(Error("Upload canceled"));
      signal.addEventListener("abort", abort, { once: true });
      reply
        .then((value) => {
          const ack = value as Stage;
          if (ack?.uploadId) pending.add(ack.uploadId);
          if (ack?.id) staged.add(ack.id);
          if (signal.aborted) cancel();
          guard();
          resolve(ack);
        })
        .catch(reject)
        .finally(() => signal.removeEventListener("abort", abort));
    });
  }
  async function stage(file: DraftImage) {
    const { data, size, mediaType } = file;
    check(!file.directory && data.length === Math.ceil(size / 3) * 4);
    const kind = file.kind ?? "image",
      name = uploadName(file);
    const first = Math.min(chunkSize, size);
    let ack: Stage;
    try {
      ack = await request("stage-upload-start", {
        kind,
        name,
        mediaType,
        size,
        final: first === size,
        data: slice(data, 0, first),
      });
    } catch (error) {
      if ((error as { code?: string })?.code !== "bot/not-found") throw error;
      if (size > legacyLimit) throw Error("Update DS Bot to send files larger than 2.8 MB");
      ack = await request(kind === "image" ? "stage-image" : "stage-file", {
        name,
        mediaType,
        data,
      });
    }
    const uploadId = ack?.uploadId;
    if (uploadId) {
      const chunk = Math.min(ack.chunkBytes ?? chunkSize, chunkSize);
      check(Number.isSafeInteger(chunk) && chunk > 0 && ack.offset === first);
      let offset = first,
        retries = 0;
      while (offset < size) {
        const end = Math.min(size, offset + chunk);
        try {
          ack = await request("stage-upload-chunk", {
            uploadId,
            offset,
            final: end === size,
            data: slice(data, offset, end),
          });
        } catch (error) {
          const failure = error as { code?: string; details?: { expectedOffset?: number } };
          const expected = failure?.details?.expectedOffset;
          if (
            failure?.code !== "bot/conflict" ||
            expected === undefined ||
            !Number.isSafeInteger(expected) ||
            expected < 0 ||
            expected > end ||
            ++retries > 3
          )
            throw error;
          offset = expected;
          continue;
        }
        check(ack?.offset === end && (!ack.done || end === size));
        offset = end;
      }
      if (!ack.id) ack = await request("stage-upload-finish", { uploadId });
      if (ack?.id) pending.delete(uploadId);
    }
    check(
      typeof ack?.id === "string" && ack.id.trim() && (ack.size === undefined || ack.size === size),
    );
    (kind === "image" ? ids.images : ids.files).push(ack.id);
  }
  try {
    for (const file of items) await stage(file);
    guard();
    transfer.ready();
    await send(ids);
  } catch (error) {
    cancel();
    throw error;
  }
}
