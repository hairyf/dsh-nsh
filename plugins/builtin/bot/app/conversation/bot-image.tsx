import { computed, effect, linkedSignal, signal } from "nsh";
import type { TextViewImage } from "nsh/base";
import { Thumbnail } from "../../../../../client/app/features/chat/attachments";
import { Button, colors, Spinner } from "../../../../../client/components/gallery-ui";
import { ImageViewer } from "../../../../../client/components/longbridge/image-viewer";
import type { Message } from "../../shared/api";
import type { ImageRequest } from "../../shared/images";
import type { ChatProps } from "../contracts";

type Props = {
  chat: ChatProps;
  message?: Message;
  image?: TextViewImage;
  attachment?: NonNullable<Message["imageRefs"]>[number];
};

function requestFor(p: Props): ImageRequest {
  const target = p.chat.target;
  const sessionId = p.message?.sessionId || target.sessionId || target.id;
  if (p.attachment) return { sessionId, attachmentId: p.attachment.attachmentId };
  const botId = p.message?.botId;
  return { sessionId, path: p.image!.src, ...(botId ? { botId } : {}) };
}

export function BotImage(p: Props) {
  const { t } = p.chat;
  const label = () => p.image?.alt || p.attachment?.name || t("查看图片", "View image");
  const identity = computed(() => JSON.stringify(requestFor(p)));
  const source = linkedSignal(() => {
    identity();
    return "";
  });
  const viewer = linkedSignal<TextViewImage | null>(() => {
    identity();
    return null;
  });
  const failed = signal(false);
  const loading = signal(false);
  let revision = 0;
  let fullSize = false;

  async function load(preview: boolean) {
    const ticket = ++revision;
    failed.set(false);
    loading.set(true);
    try {
      const direct = p.image?.src;
      const photo =
        direct && /^(https?:\/\/|data:image\/)/i.test(direct)
          ? { src: direct, preview: false }
          : await p.chat.images?.get(requestFor(p), preview);
      if (ticket !== revision) return;
      if (!photo) throw Error("Missing image");
      if (preview) {
        fullSize = !photo.preview;
        source.set(photo.src);
      } else viewer.set({ src: photo.src, alt: label() });
    } catch {
      if (ticket === revision) failed.set(true);
    } finally {
      if (ticket === revision) loading.set(false);
    }
  }
  effect(() => {
    identity();
    const ticket = ++revision;
    queueMicrotask(() => {
      if (ticket === revision) void load(true);
    });
    return () => {
      revision++;
    };
  });
  return (
    <>
      <If when={!!source()}>
        <Thumbnail
          src={source()}
          name={label()}
          testID="bot-image-preview"
          width={230}
          height={150}
          onError={() => {
            source.set("");
            failed.set(true);
          }}
          onOpen={() => {
            if (loading()) return;
            if (fullSize) viewer.set({ src: source(), alt: label() });
            else void load(false);
          }}
        />
      </If>
      <If when={loading()}>
        <Spinner size={16} tint={colors.muted} />
      </If>
      <If when={failed()}>
        <Button
          variant="ghost"
          size="small"
          label={t("重试加载图片", "Retry image")}
          onPress={() => load(!source())}
        />
      </If>
      <If when={!!viewer()}>
        <ImageViewer image={viewer()} onClose={() => viewer.set(null)} />
      </If>
    </>
  );
}
