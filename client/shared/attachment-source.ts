import { cleanup, computed, effect, linkedSignal, untracked } from "nsh";
import type { DshStore } from "./app-store";
import type { AttachmentRef } from "./domain-types";

export function isSessionImage(file: AttachmentRef) {
  return !!file.id && /^image\/(png|jpeg|gif|webp)$/.test(file.mediaType);
}

// A recycled row may remount repeatedly while streaming. Share in-flight loads
// per store and bound retained base64 by bytes as well as entry count.
type CachedImage = { pending: Promise<string>; bytes: number };
const caches = new WeakMap<DshStore, Map<string, CachedImage>>();
function source(
  store: DshStore,
  key: string,
  sid: string,
  a: AttachmentRef,
  retry: boolean,
  queueItemId?: string,
) {
  let cache = caches.get(store);
  if (!cache) caches.set(store, cache = new Map());
  const saved = cache.get(key);
  if (saved && !retry) return saved.pending;
  const load = async () => {
    if (!isSessionImage(a)) throw new Error("image/unsupported");
    const src = queueItemId
      ? await store.requestAsync<string>("sessions/attachment", {
          sessionId: sid,
          attachmentId: a.id,
          queueItemId,
        })
      : await store.backend.sessionImage?.(sid, a.id);
    if (!src?.startsWith(`data:${a.mediaType};base64,`)) throw new Error("image/unavailable");
    return src;
  };
  const pending = load();
  cache.set(key, { pending, bytes: a.sizeBytes });
  void pending.catch(() => {
    if (cache.get(key)?.pending === pending) cache.delete(key);
  });
  let bytes = 0;
  let count = 0;
  for (const [k, entry] of [...cache].reverse()) {
    bytes += entry.bytes;
    if (bytes > 12 * 1024 * 1024 || ++count > 24) cache.delete(k);
  }
  return pending;
}

export function attachmentSource(
  store: DshStore,
  file: () => AttachmentRef,
  queueId?: () => string | null,
) {
  const identity = computed(() =>
    JSON.stringify([
      store.deviceScope?.(),
      store.activeSessionId(),
      queueId?.(),
      file().id,
      file().sizeBytes,
      file().width,
      file().height,
      file().mediaType,
    ]),
  );
  const retry = linkedSignal((): number => {
    identity();
    return 0;
  });
  const src = linkedSignal((): string => {
    identity();
    retry();
    return "";
  });
  const failed = linkedSignal((): boolean => {
    identity();
    retry();
    return !store.activeSessionId();
  });
  let version = 0;
  cleanup(() => { version++; });
  effect(() => {
    const key = identity();
    const sid = store.activeSessionId();
    const attempt = retry();
    const token = ++version;
    const queueItemId = queueId?.();
    if (!sid || (queueId && !queueItemId)) return;
    source(store, key, sid, untracked(file), attempt > 0, queueItemId ?? undefined).then(
      (value) => {
        if (version === token) src.set(value);
      },
      () => {
        if (version === token) failed.set(true);
      },
    );
  });
  return { src, failed, retry: () => retry.update(n => n + 1) };
}
