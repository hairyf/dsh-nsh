import { effect, Image, signal, Text, View } from "nsh";
import type { TextViewImage } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { colors, Press } from "../gallery-ui";
import { ImageViewer } from "./image-viewer";

export function WorkspaceImage(p: { store: DshStore; path: string; alt: string }) {
  const src = signal(""), failed = signal(false), ratio = signal(1.6);
  const viewing = signal<TextViewImage | null>(null);
  const caption = () => p.alt || p.path.split("/").pop() || p.path;
  effect(() => {
    const cwd = p.store.transcript().cwd, path = p.path;
    let active = true;
    viewing.set(null);
    src.set("");
    failed.set(!cwd);
    if (cwd) void p.store.requestAsync<string>("files/image", { cwd, path }).then(
      data => { if (active) src.set(data); },
      () => { if (active) failed.set(true); },
    );
    return () => { active = false; };
  });
  return <View style={{ gap: 6 }}>
    <If when={!!src() && !failed()}>
      <Press accessibilityLabel={caption()} onPress={() => viewing.set({ src: src(), alt: caption() })}>
        <Image src={src()} onLoad={({size}) => { if (size.height) ratio.set(size.width / size.height); }}
          onError={() => failed.set(true)}
          style={{ width: "100%", aspectRatio: ratio(), maxHeight: 480, objectFit: "contain", borderRadius: 8 }} />
      </Press>
    </If>
    <Text style={{ color: colors.muted, fontSize: 13, userSelect: "text" }}>
      {failed() ? `${caption()} · ${p.store.settings().lang === "zh-CN" ? "图片不可用" : "Image unavailable"} (${p.path})` : caption()}
    </Text>
    <ImageViewer image={viewing()} onClose={() => viewing.set(null)} />
  </View>;
}
