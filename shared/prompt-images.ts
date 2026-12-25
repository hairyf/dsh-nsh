// Draft image bytes stay in memory. Never include them in prompt history,
// draft persistence, command arguments, or an optimistic transcript row.
export const IMAGE_LIMIT = 5 * 1024 * 1024;
export const IMAGE_COUNT = 4;
export const MESSAGE_LIMIT = 10 * 1024 * 1024;
const types = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export type DraftImage = { mediaType: string; size: number; data: string; name?: string; kind?: "file" };
export type ImageReceipt = { type: "file"; receiptId: string };
export type Upload = (image: DraftImage) => ImageReceipt;

type Metadata = Omit<DraftImage, "data">;
export function validateImages(images: readonly Metadata[]) {
  if (images.some(image => image.kind === "file")) throw new Error("image/unsupported");
  validateAttachments(images);
}

export function validateAttachments(images: readonly Metadata[]) {
  if (images.length > IMAGE_COUNT) throw new Error("image/count");
  let total = 0;
  for (const image of images) {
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
  const extensions: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf" };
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

async function encodeFiles(files: readonly File[], metadata: Metadata[]) {
  const result: DraftImage[] = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) throw new Error("image/invalid");
    // A multiple of three keeps padding confined to the final chunk. Keep
    // each call well below the JS VM's argument/stack limits.
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 3072) {
      chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 3072))));
    }
    result.push({ data: chunks.join(""), ...metadata[result.length] });
  }
  return result;
}

// Reuse a confirmed receipt for a partial upload or an unknown prompt
// outcome. The host binds each receipt to one Session and one request id.
export function imageUploads() {
  const receipts = new WeakMap<DraftImage, { sessionId: string; receipt: ImageReceipt }>();
  function stage(sessionId: string, images: readonly DraftImage[], upload: Upload) {
    validateAttachments(images);
    return images.map(image => {
      const saved = receipts.get(image);
      if (saved?.sessionId === sessionId) return saved.receipt;
      const receipt = upload(image);
      if (receipt?.type !== "file" || !receipt.receiptId?.trim()) throw new Error("image/invalid-receipt");
      receipts.set(image, { sessionId, receipt });
      return receipt;
    });
  }
  function forget(images: readonly DraftImage[]) {
    for (const image of images) receipts.delete(image);
  }
  return { stage, forget };
}
