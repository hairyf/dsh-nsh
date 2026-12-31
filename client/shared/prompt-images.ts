// Draft image bytes stay in memory. Never include them in prompt history,
// draft persistence, command arguments, or an optimistic transcript row.
export const IMAGE_LIMIT = 5 * 1024 * 1024;
export const IMAGE_COUNT = 4;
export const MESSAGE_LIMIT = 10 * 1024 * 1024;
// The ChatGPT composer compares UTF-16 lengths before trimming or normalizing line breaks.
const PASTE_ATTACHMENT_MIN = 5000;
const PASTE_INLINE_MAX = 25000;
const types = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export type DraftImage = {
  mediaType: string;
  size: number;
  data: string;
  name?: string;
  kind?: "file";
  /** Directory references are sent as path mentions and never have upload bytes. */
  directory?: string;
  pasted?: { preview: string; text?: string };
};
export type ImageReceipt = { type: "file"; receiptId: string };
export type Upload = (image: DraftImage) => ImageReceipt;

export function pathToken(path: string): string {
  if (path.includes('"')) return "@" + JSON.stringify(path);
  return /\s/u.test(path) ? '@"' + path + '"' : "@" + path;
}

// DSH decodes the JSON string from a canonical unpadded base64url URI.
export function sessionToken(id: string, title: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify(id));
  const payload = encodeBytes(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const label = (title || id).replace(/[\\\]]/g, "\\$&");
  return "@[" + label + "](dsh-session:" + payload + ")";
}

type Metadata = Omit<DraftImage, "data">;
export function validateImages(images: readonly Metadata[]) {
  if (images.some(image => image.kind === "file")) throw new Error("image/unsupported");
  validateAttachments(images);
}

export function validateAttachments(images: readonly Metadata[]) {
  if (images.length > IMAGE_COUNT) throw new Error("image/count");
  let total = 0;
  for (const image of images) {
    if (image.directory !== undefined) {
      if (!image.directory || /\p{Cc}/u.test(image.directory) || image.kind !== "file" ||
          image.mediaType !== "inode/directory" || image.size !== 0) throw new Error("image/unsupported");
      continue;
    }
    if (image.kind === "file") {
      if (!image.name?.trim() || /[\\/:]/.test(image.name) || image.mediaType.startsWith("image/")) throw new Error("image/unsupported");
    } else if (!types.includes(image.mediaType)) throw new Error("image/unsupported");
    if (!Number.isSafeInteger(image.size) || image.size < 1 || image.size > IMAGE_LIMIT) throw new Error("image/too-large");
    total += image.size;
  }
  if (total > MESSAGE_LIMIT) throw new Error("image/total");
}

export async function readPasteFiles(files: readonly File[]): Promise<DraftImage[]> {
  const meta = files.map(file => ({ mediaType: file.type, size: file.size }));
  validateImages(meta);
  return encodeFiles(files, meta);
}

type ConvertBitmap = (data: string) => DraftImage;
export async function readDraftFiles(files: readonly File[], existing: readonly DraftImage[] = [], convert?: ConvertBitmap) {
  const extensions: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  const metadata = files.map(({ name, type, size }): Metadata => {
    const ext = name.split(".").pop()?.toLowerCase() ?? "";
    const mediaType = (type && type !== "application/octet-stream" ? type : extensions[ext]) || "application/octet-stream";
    return mediaType.startsWith("image/") ? { name, mediaType, size } : { kind: "file", name, mediaType, size };
  });
  if (existing.length + files.length > IMAGE_COUNT) throw new Error("image/count");
  const result: DraftImage[] = [];
  for (const [i, meta] of metadata.entries()) {
    const bitmap = meta.mediaType === "image/bmp" && convert;
    if (bitmap) {
      if (meta.size > 16 * 1024 * 1024) throw new Error("image/too-large");
    } else validateAttachments([...existing, ...result, meta]);
    const [file] = await encodeFiles([files[i]], [meta]);
    result.push(bitmap ? bitmap(file.data) : file);
  }
  validateAttachments([...existing, ...result]);
  return result;
}

export function attachPastedText(store: {
  sending(): boolean;
  draftImages(): readonly DraftImage[];
  attachImages(files: DraftImage[]): void;
}, text: string): boolean {
  if (text.length < PASTE_ATTACHMENT_MIN || store.sending()) return false;
  const files = store.draftImages();
  if (files.length >= IMAGE_COUNT) return false;
  try {
    store.attachImages([pastedTextFile(text, files)]);
    return true;
  } catch (error) {
    // A full attachment budget still permits an ordinary text paste.
    if (error instanceof Error && error.message.startsWith("image/")) return false;
    throw error;
  }
}

export function pastedTextFile(text: string, existing: readonly DraftImage[] = []): DraftImage {
  let name = "Pasted text.txt";
  let number = 2;
  while (existing.some(file => file.name === name)) name = `Pasted text (${number++}).txt`;
  if (text.length > IMAGE_LIMIT) throw new Error("image/too-large");
  const bytes = new TextEncoder().encode(text);
  const file = { kind: "file" as const, mediaType: "text/plain", name, size: bytes.length };
  validateAttachments([...existing, file]);
  const title = text.trim().replace(/\s+/g, " ");
  const preview = title.length <= 80 ? title : title.slice(0, 79).replace(/[\uD800-\uDBFF]$/, "") + "…";
  return { ...file, data: encodeBytes(bytes), pasted: { preview, text: text.length <= PASTE_INLINE_MAX ? text : undefined } };
}

function encodeBytes(bytes: Uint8Array) {
  // A multiple of three keeps padding confined to the final chunk. Keep
  // each call well below the JS VM's argument/stack limits.
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 3072) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 3072))));
  }
  return chunks.join("");
}

async function encodeFiles(files: readonly File[], metadata: Metadata[]) {
  const result: DraftImage[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error("image/invalid");
    result.push({ data: encodeBytes(bytes), ...metadata[result.length] });
  }
  return result;
}

// Reuse a confirmed receipt for a partial upload or an unknown prompt
// outcome. The host binds each receipt to one Session and one request id.
export function imageUploads() {
  const receipts = new WeakMap<DraftImage, { sessionId: string; receipt: ImageReceipt }>();
  function cached(sessionId: string, image: DraftImage) {
    const saved = receipts.get(image);
    return saved?.sessionId === sessionId ? saved.receipt : undefined;
  }
  function save(sessionId: string, image: DraftImage, receipt: ImageReceipt) {
    if (receipt?.type !== "file" || !receipt.receiptId?.trim()) throw new Error("image/invalid-receipt");
    receipts.set(image, { sessionId, receipt });
    return receipt;
  }
  function stage(sessionId: string, images: readonly DraftImage[], upload: Upload) {
    validateAttachments(images);
    return images.filter(image => !image.directory).map(image =>
      cached(sessionId, image) ?? save(sessionId, image, upload(image)));
  }
  async function stageAsync(sessionId: string, images: readonly DraftImage[], upload: (image: DraftImage) => Promise<ImageReceipt>) {
    validateAttachments(images);
    const result: ImageReceipt[] = [];
    for (const image of images) {
      if (!image.directory) result.push(cached(sessionId, image) ?? save(sessionId, image, await upload(image)));
    }
    return result;
  }
  function forget(images: readonly DraftImage[]) {
    for (const image of images) receipts.delete(image);
  }
  return { stage, stageAsync, forget };
}
