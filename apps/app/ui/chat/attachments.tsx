import { cleanup, computed, effect, Image, linkedSignal, signal, Text, untracked, View } from "nsh";
import type { TextViewImage } from "nsh/base";
import { colors, Icon, Spinner } from "../../../../components/gallery-ui/index";
import { ImageViewer } from "../../../../components/longbridge/image-viewer";
import type { DshStore } from "../../../../shared/app-store";
import type { AttachmentRef, TranscriptItem } from "../../../../shared/domain-types";

// A recycled row may remount repeatedly while streaming. Share in-flight loads
// per store and bound retained base64 by bytes as well as entry count.
type CachedImage = { pending: Promise<string>; bytes: number };
const caches = new WeakMap<DshStore, Map<string, CachedImage>>();
function source(store: DshStore, key: string, sid: string, a: AttachmentRef, retry: boolean) {
  let cache = caches.get(store);
  if (!cache) caches.set(store, cache = new Map());
  const saved = cache.get(key);
  if (saved && !retry) return saved.pending;
  const load = async () => {
    const src = await store.backend.sessionImage?.(sid, a.id);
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

export function Thumbnail(p: { src: string; name: string; testID: string; width: number; height: number; onError?: () => void }) {
  const viewing = signal<TextViewImage | null>(null);
  const used = signal(false);
  return <>
    <View role="button" testID={p.testID} accessibilityLabel={p.name}
      onPress={() => { used.set(true); viewing.set({ src: p.src, alt: p.name }); }}
      style={{ width: p.width, maxWidth: "100%", height: p.height, borderWidth: 1, borderColor: colors.border,
        borderRadius: 12, overflow: "hidden", cursor: "pointer", backgroundColor: colors.surface }}>
      <Image src={p.src} onError={() => p.onError?.()} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
    </View>
    {used() ? <ImageViewer image={viewing()} onClose={() => viewing.set(null)} /> : null}
  </>;
}

function HistoryImage(p: { store: DshStore; attachment: () => AttachmentRef }) {
  const { store, attachment: file } = p;
  const identity = computed(() => JSON.stringify([store.activeSessionId(), file().id, file().sizeBytes, file().width, file().height, file().mediaType]));
  const retry = linkedSignal((): number => { identity(); return 0; });
  const src = linkedSignal((): string => { identity(); retry(); return ""; });
  const failed = linkedSignal((): boolean => { identity(); retry(); return !store.activeSessionId(); });
  const ratio = () => (file().width || 4) / (file().height || 3);
  const width = () => Math.max(72, Math.min(252, 190 * ratio()));
  const height = () => Math.max(56, Math.min(190, 252 / ratio()));
  const name = () => file().name || file().mediaType;
  let version = 0;
  cleanup(() => { version++; });
  effect(() => {
    const key = identity();
    const sid = store.activeSessionId();
    const attempt = retry();
    const token = ++version;
    if (!sid) return;
    source(store, key, sid, untracked(file), attempt > 0).then(value => {
      if (version === token) src.set(value);
    }, () => { if (version === token) failed.set(true); });
  });
  return <If when={!!src() && !failed()} else={
    <View role="button" testID="attachment-placeholder" onPress={() => { if (failed()) retry.update(n => n + 1); }}
      style={{ width: width(), height: height(), alignItems: "center", justifyContent: "center", gap: 6,
        borderWidth: 1, borderRadius: 12, borderColor: colors.border }}>
      <If when={failed()} else={<Spinner size={16} tint={colors.muted} />}>
        <Icon name="image" size={18} tint={colors.muted} />
        <Text style={{ fontSize: 12, color: colors.muted, numberOfLines: 1 }}>{name()}</Text>
        <Text style={{ fontSize: 12, color: colors.text }}>{store.settings().lang === "zh-CN" ? "点击重试" : "Retry"}</Text>
      </If>
    </View>
  }>
    <Thumbnail src={src()} name={name()} testID={`attachment-image-${file().id}`} width={width()} height={height()} onError={() => failed.set(true)} />
  </If>;
}

export function Attachments(props: { store: DshStore; item: () => TranscriptItem }) {
  return <Each of={props.item().attachments} key="index">{a => (
    <If when={a().mediaType.startsWith("image/") && !!a().id} else={
      <View style={{ maxWidth: "82%", flexDirection: "row", gap: 8, alignItems: "center", paddingHorizontal: 12, paddingVertical: 10,
        borderRadius: 12, borderWidth: 1, borderColor: colors.border }}>
        <Icon name="file" size={18} tint={colors.muted} />
        <Text style={{ flexShrink: 1, userSelect: "text", fontSize: 14, color: colors.text }}>{a().name || a().mediaType || a().id}</Text>
      </View>
    }>
      <HistoryImage store={props.store} attachment={a} />
    </If>
  )}</Each>;
}
