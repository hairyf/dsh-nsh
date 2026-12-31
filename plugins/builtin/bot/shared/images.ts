import type { botApi } from "./api";

export type ImageRequest = { sessionId: string } & (
  | { path: string; botId?: string }
  | { attachmentId: string }
);
type Chunk = {
  mime?: string;
  bytes?: string;
  data?: string;
  rev?: string;
  preview?: boolean;
  size?: number;
  unchanged?: boolean;
  nextOffset?: number;
  done?: boolean;
};
type Photo = { src: string; rev?: string; preview: boolean };
type Api = Pick<ReturnType<typeof botApi>, "call">;
const maxBytes = 16 * 1024 * 1024;

// DS Bot mobile/src/team/image-cache.ts. Each authenticated Bot API owns a separate cache.
export function botImages(api: Api) {
  const cache = new Map<string, Photo>();
  const loading = new Map<string, Promise<Photo>>();
  let total = 0;
  let closed = false;

  async function read(request: ImageRequest, preview: boolean, previous?: Photo): Promise<Photo> {
    const endpoint = "path" in request ? "markdown-image" : "image";
    const body = { ...request, chunkable: true, preview };
    const first = await api.call<Chunk>(endpoint, {
      ...body,
      ...(previous?.rev ? { knownRev: previous.rev } : {}),
    });
    if (first.unchanged && previous) return previous;
    const mime = first.mime || "image/png";
    if (!/^image\/(?:png|jpeg|gif|webp|svg\+xml|avif)$/i.test(mime))
      throw Error("Invalid image type");
    const parts: string[] = [];
    let chunk = first;
    let offset = 0;
    for (;;) {
      if (closed) throw Error("Image request expired");
      const encoded = endpoint === "image" ? chunk.data : chunk.bytes;
      if (
        !encoded ||
        encoded.length > maxBytes * 1.34 ||
        chunk.rev !== first.rev ||
        chunk.mime !== first.mime
      )
        throw Error("Invalid image response");
      const part = atob(encoded);
      offset += part.length;
      if (
        !part.length ||
        offset > maxBytes ||
        (chunk.nextOffset !== undefined && chunk.nextOffset !== offset)
      )
        throw Error("Invalid image chunk");
      parts.push(part);
      if (chunk.done !== false) break;
      if (!chunk.nextOffset || offset >= maxBytes) throw Error("Invalid image offset");
      chunk = await api.call<Chunk>(endpoint, {
        ...body,
        offset,
        ...(first.rev ? { version: first.rev } : {}),
      });
    }
    if (first.size !== undefined && offset !== first.size) throw Error("Incomplete image");
    const base64 =
      parts.length === 1
        ? endpoint === "image"
          ? first.data!
          : first.bytes!
        : btoa(parts.join(""));
    return { src: "data:" + mime + ";base64," + base64, rev: first.rev, preview: !!first.preview };
  }

  function get(request: ImageRequest, preview: boolean) {
    const key = JSON.stringify([request, preview]);
    const pending = loading.get(key);
    if (pending) return pending;
    if (closed || !request.sessionId) return Promise.reject(Error("Missing image session"));
    const previous = cache.get(key);
    if (previous && "attachmentId" in request) return Promise.resolve(previous);
    const task = read(request, preview, previous)
      .then((photo) => {
        if (closed) throw Error("Image request expired");
        if (cache.delete(key)) total -= previous!.src.length;
        cache.set(key, photo);
        total += photo.src.length;
        for (const [id, entry] of cache) {
          if (total <= maxBytes && cache.size <= 32) break;
          cache.delete(id);
          total -= entry.src.length;
        }
        return photo;
      })
      .finally(() => loading.delete(key));
    loading.set(key, task);
    return task;
  }
  return {
    get,
    close() {
      closed = true;
      cache.clear();
      loading.clear();
    },
  };
}
