import { Image, signal, Text, View } from "nsh";
import type { TextViewImage } from "nsh/base";
import { colors, Icon, Spinner } from "../../../../components/gallery-ui/index";
import { ImageViewer } from "../../../../components/longbridge/image-viewer";
import { attachmentSource, isSessionImage } from "../../../../shared/attachment-source";
import type { DshStore } from "../../../../shared/app-store";
import type { AttachmentRef, TranscriptItem } from "../../../../shared/domain-types";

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
  const { src, failed, retry } = attachmentSource(store, file);
  const ratio = () => (file().width || 4) / (file().height || 3);
  const width = () => Math.max(72, Math.min(252, 190 * ratio()));
  const height = () => Math.max(56, Math.min(190, 252 / ratio()));
  const name = () => file().name || file().mediaType;
  return <If when={!!src() && !failed()} else={
    <View role="button" testID="attachment-placeholder" onPress={() => { if (failed()) retry(); }}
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
    <If when={isSessionImage(a())} else={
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
