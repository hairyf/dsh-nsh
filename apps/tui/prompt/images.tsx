import { Button } from "nsh/base";
import { cleanup, Clipboard, platform, signal, Text, View, type PasteEvent } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { readPasteFiles, type DraftImage } from "../../../shared/prompt-images";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { localized } from "../utils/locale";
import { pastedPaths } from "./editor";

export function promptPaste(store: DshStore, allowed: () => boolean, insert: (text: string) => void, revision: () => number) {
  const busy = signal(false);
  let disposed = false;
  cleanup(() => { disposed = true; });
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  function warn(error: unknown) {
    const reason = error instanceof Error ? error.message : "";
    const detail = reason === "image/memory" ? t("Remove images from other drafts first.", "请先移除其他草稿的图片。")
      : reason.startsWith("image/") && !reason.includes("clipboard")
        ? t("PNG, JPEG, GIF or WebP only. Up to 4 images, 5 MiB each, 10 MiB total.", "仅支持 PNG、JPEG、GIF、WebP；最多 4 张，每张 5 MiB，合计 10 MiB。")
        : t("Could not read the clipboard.", "无法读取剪贴板。");
    store.showNotice(t("Paste", "粘贴"), detail, "warning");
  }
  // No clipboard polling. Native paste events carry their own payload; only
  // an explicit paste shortcut in a terminal asks for the local bitmap.
  async function paste(event?: PasteEvent) {
    if (disposed || busy() || !allowed() || store.sending()) return;
    const generation = store.draftGeneration();
    const expected = revision();
    const draft = store.draft();
    const images = store.draftImages();
    const current = () => !disposed && allowed() && !store.sending() && generation === store.draftGeneration()
      && expected === revision() && draft === store.draft() && images === store.draftImages();
    busy.set(true);
    try {
      if (event) {
        if (event.tooLarge.length) throw new Error("image/too-large");
        if (event.files.length) {
          const files = await readPasteFiles(event.files);
          if (current()) store.attachImages(files);
        } else insert(pastedPaths(event.uris) || event.text);
        return;
      }
      if (platform.idiom === "terminal") {
        const image = store.request<DraftImage | null>("clipboard/image");
        if (image) { if (current()) store.attachImages([image]); return; }
      }
      const text = await Clipboard.readText();
      if (current()) insert(text);
    } catch (error) {
      if (current()) warn(error);
    } finally { if (!disposed) busy.set(false); }
  }
  return { paste, busy, shortcut: () => { void paste(); } };
}

export function ImageStrip(props: { store: DshStore; focus: () => void }) {
  const store = props.store;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const style = { height: CELL_HEIGHT, lineHeight: CELL_HEIGHT, numberOfLines: 1 } as const;
  return <If when={store.draftImages().length > 0}>
    <View testID="tui-draft-images" style={{ flexDirection: "row", flexWrap: "wrap", columnGap: CELL_WIDTH }}>
      <Each of={store.draftImages()} key="index">{(image, i) =>
        <Button testID={`tui-remove-image-${i() + 1}`} focusable={false} accessibilityLabel={t(`Remove image ${i() + 1}`, `移除图片 ${i() + 1}`)}
          tooltip={`${image().mediaType} · ${Math.ceil(image().size / 1024)} KiB`}
          onPress={() => { store.removeImage(i()); props.focus(); }}>
          <Text class="text-xs font-mono text-foreground" style={style}>{`[${t("Image", "图片")} #${i() + 1} ×]`}</Text>
        </Button>}
      </Each>
      <Text class="text-xs font-mono text-muted-foreground" style={style}>{t("Alt+Del remove last", "Alt+Del 移除末张")}</Text>
    </View>
  </If>;
}
