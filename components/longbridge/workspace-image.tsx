import { computed, effect, Image, signal, Text, View } from "nsh";
import type { TextViewImage } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { colors, Press } from "../gallery-ui";
import { ImageViewer } from "./image-viewer";

// The list recycles off-screen messages. Keep dimensions longer than the bytes
// so an evicted screenshot still occupies the same space during a reload.
type Entry = { pending?: Promise<string>; src?: string; ratio?: number; loaded?: number };
const caches = new WeakMap<DshStore, Map<string, Entry>>();
function cacheFor(store: DshStore) {
  let cache = caches.get(store);
  if (!cache) caches.set(store, cache = new Map());
  return cache;
}
function trim(cache: Map<string, Entry>) {
  let chars = 0;
  for (const item of [...cache.values()].reverse()) {
    if (!item.src) continue;
    chars += item.src.length;
    if (chars > 16 * 1024 * 1024) item.src = undefined;
  }
  while (cache.size > 256) cache.delete(cache.keys().next().value!);
}

export function WorkspaceImage(p: { store: DshStore; path: string; alt: string }) {
  const store = p.store, cache = cacheFor(store);
  // Only a change of source should trigger a read, not every transcript tick.
  const identity = computed(() => JSON.stringify([store.runtime().profile, store.runtime().dshUrl,
    store.transcript().sessionId, store.transcript().cwd, p.path]));
  return <Each of={[identity()]} key={key => key}>{key => {
    const id = key(), path = p.path, { cwd, sessionId } = store.transcript();
    const entry: Entry = cache.get(id) ?? {};
    cache.delete(id);
    cache.set(id, entry);
    trim(cache);
    const src = signal(entry.src ?? ""), failed = signal(!cwd), ratio = signal(entry.ratio ?? 1.6);
    const viewing = signal<TextViewImage | null>(null), used = signal(false);
    const caption = () => p.alt || path.split("/").pop() || path;
    effect(() => {
      if (!cwd || (entry.src && Date.now() - (entry.loaded ?? 0) < 60000)) return;
      let active = true;
      if (!entry.pending) {
        entry.pending = store.requestAsync<string>("files/image", { cwd, path, sessionId }).then(data => {
          entry.src = data;
          entry.loaded = Date.now();
          trim(cache);
          return data;
        }).finally(() => { entry.pending = undefined; });
      }
      void entry.pending.then(data => { if (active) src.set(data); }, () => {
        if (active && !entry.src) failed.set(true);
      });
      return () => { active = false; };
    });
    return <View style={{ gap: 6 }}>
      <If when={!failed()}>
        <Press accessibilityLabel={caption()} disabled={!src()} hoverStyle={{opacity:1}}
          style={{ width: "100%", aspectRatio: ratio(), maxHeight: 480, borderRadius: 8, overflow: "hidden", backgroundColor: colors.surface }}
          onPress={() => { used.set(true); viewing.set({ src: src(), alt: caption() }); }}>
          <If when={!!src()}>
            <Image src={src()} fadeDuration={0} onLoad={({size}) => {
              if (size.width && size.height) ratio.set(entry.ratio = size.width / size.height);
            }} onError={() => { entry.src = undefined; failed.set(true); }}
              style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          </If>
        </Press>
      </If>
      <Text style={{ color: colors.muted, fontSize: 13, userSelect: "text" }}>
        {failed() ? `${caption()} · ${store.settings().lang === "zh-CN" ? "图片不可用" : "Image unavailable"} (${path})` : caption()}
      </Text>
      <If when={used()}><ImageViewer image={viewing()} onClose={() => viewing.set(null)} /></If>
    </View>;
  }}</Each>;
}
