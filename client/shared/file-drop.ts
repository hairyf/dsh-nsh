import fs from "fs/promises";
import type { DshStore } from "./app-store";
import { IMAGE_COUNT, IMAGE_LIMIT, readDraftFiles, type DraftImage } from "./prompt-images";
import { localWorkspace } from "./workspace-access";

// Only native file events grant access to these paths. Never call this for
// pasted text, web links or a path from a transcript.
export function localDropPath(uri: string): string {
  if (!/^file:\/\/\/(?!\/)/i.test(uri) || /[?#\\]|%2f|%5c/i.test(uri)) throw new Error("file/path");
  const path = decodeURIComponent(uri.slice(7)).replace(/^\/([a-z]:\/)/i, "$1");
  if (/\p{Cc}|(?:^|\/)\.{1,2}(?:\/|$)/u.test(path)) throw new Error("file/path");
  return path;
}

async function droppedItem(
  uri: string,
  store: DshStore,
  workspace?: string,
): Promise<File | DraftImage> {
  const path = localDropPath(uri);
  const stat = await fs.stat(path);
  const name = path.split("/").filter(Boolean).at(-1) || path;
  if (stat.isDirectory()) {
    if (!localWorkspace(store, workspace ?? store.transcript().cwd ?? ""))
      throw new Error("file/remote-folder");
    return { kind: "file", name, directory: path, mediaType: "inode/directory", data: "", size: 0 };
  }
  if (!stat.isFile() || stat.size > IMAGE_LIMIT) throw new Error("image/too-large");
  return new File([await fs.readFile(path)], name);
}

export async function readDroppedFiles(
  store: DshStore,
  files: readonly File[],
  uris: readonly string[],
  current: () => boolean,
  existing = store.draftImages(),
  workspace?: string,
) {
  if (files.length + uris.length + existing.length > IMAGE_COUNT) throw new Error("image/count");
  const items = [
    ...files,
    ...(await Promise.all(uris.map((uri) => droppedItem(uri, store, workspace)))),
  ];
  if (!current()) return [];
  const bytes = items.filter((item): item is File => item instanceof File);
  const encoded = await readDraftFiles(bytes, existing, data => {
    if (!current()) throw new Error("draft/expired");
    return store.request("clipboard/convertBitmap", { data });
  });
  let next = 0;
  return items.map(item => item instanceof File ? encoded[next++] : item);
}
