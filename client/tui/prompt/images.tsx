import { Button } from "nsh/base";
import { Tip } from "../../components/gallery-ui/tip";
import { ImageInspector, imageInspectorOpen } from "./image-inspector";
import {
  keymap,
  effect,
  linkedSignal,
  cleanup,
  Clipboard,
  computed,
  Image,
  platform,
  signal,
  Text,
  View,
  windowSize,
  type PasteEvent,
  type ViewProps,
} from "nsh";
import type { DshStore } from "../../shared/app-store";
import {
  attachPastedText,
  IMAGE_COUNT,
  readDraftFiles,
  validateImages,
  type DraftImage,
} from "../../shared/prompt-images";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { truncateCells } from "../utils/cells";
import { localized } from "../utils/locale";
import { droppedImagePath } from "./image-path";
import { pastedPaths, sanitizePastedText } from "./editor";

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
      if (event?.tooLarge.length) throw new Error("image/too-large");
      if (event?.files.length) {
        const files = await readDraftFiles(event.files, images, data => store.request("clipboard/convertBitmap", { data }));
        validateImages(files);
        if (current()) store.attachImages(files);
        return;
      }
      if (!event && platform.idiom === "terminal") {
        const image = await store.requestAsync<DraftImage | null>("clipboard/image");
        if (!current()) return;
        if (image) { store.attachImages([image]); return; }
      }
      const uris = event?.uris ?? [];
      const text = pastedPaths(uris) || (event ? event.text : await Clipboard.readText());
      if (!current()) return;
      if (!uris.length && attachPastedText(store, text)) return;
      const paths = (uris.length ? uris : [text]).map(droppedImagePath);
      if (paths.every((path): path is string => !!path)) {
        if (images.length + paths.length > IMAGE_COUNT) throw new Error("image/count");
        const files: DraftImage[] = [];
        for (const path of paths) {
          const file = await store.requestAsync<DraftImage | null>("clipboard/droppedImage", { path });
          if (!current()) return;
          if (!file) { insert(text); return; }
          files.push(file);
        }
        store.attachImages(files);
      } else insert(text);
    } catch (error) {
      if (current()) warn(error);
    } finally { if (!disposed) busy.set(false); }
  }
  const drop: NonNullable<ViewProps["onFileDrop"]> = event => {
    if (!event.files.length && !event.uris.length) return;
    void paste({ text: "", html: "", uris: event.uris, files: event.files.flatMap(f => f.file ? [f.file] : []),
      tooLarge: event.files.filter(f => !f.file) });
  };
  return { paste, drop, busy, shortcut: () => { void paste(); } };
}

function DraftThumbnail(props: { file: DraftImage; index: number; width: number; height: number }) {
  const src = computed(() => `data:${props.file.mediaType};base64,${props.file.data}`);
  return <Image testID={`tui-draft-thumbnail-${props.index}`} src={src()} accessibilityLabel={props.file.name ?? props.file.mediaType}
    style={{ width: props.width, height: props.height, objectFit: "contain" }} />;
}

export function ImageStrip(props: {
  store: DshStore;
  focus: () => void;
  columns: () => number;
  showText: (text: string) => void;
  readOnly: boolean;
}) {
  const store = props.store;
  const t = (en: string, zh: string) => localized(store.settings().lang, en, zh);
  const rows = () => Math.min(5, Math.floor(windowSize().height / CELL_HEIGHT / 6));
  const cells = () => {
    const files = store.draftImages();
    const available = Math.floor((props.columns() + 1) / Math.max(1, files.length)) - 1;
    return Math.min(files.some(file => file.pasted) ? 32 : 16, Math.max(5, available));
  };
  const editable = computed(() => store.draftImages().findLastIndex(file => !!file.pasted?.text));
  const show = (index: number) => {
    const text = store.draftImages()[index]?.pasted?.text;
    if (!text || props.readOnly || store.sending()) return;
    const clean = sanitizePastedText(text);
    if (!clean) return;
    props.showText(clean);
    store.removeImage(index);
  };
  const gallery = computed(() => store.draftImages().filter(image => image.kind !== "file"));
  const selected = linkedSignal((): DraftImage | null => { gallery(); store.activeSessionId(); store.overlay(); return null; });
  const source = computed(() => {
    const image = selected();
    return image ? `data:${image.mediaType};base64,${image.data}` : "";
  });
  const close = () => { selected.set(null); props.focus(); };
  const step = (delta: number) => {
    const image = selected();
    if (!image) return;
    const next = gallery()[gallery().indexOf(image) + delta];
    if (next) selected.set(next);
  };
  effect(() => {
    if (store.overlay() || selected() || !gallery().length || imageInspectorOpen(store)) return;
    return keymap.bind("alt+i", () => selected.set(gallery()[0]), { when: "always", overFocused: true });
  });
  effect(() => {
    if (props.readOnly || store.sending() || selected() || imageInspectorOpen(store) || editable() < 0) return;
    return keymap.bind("alt+t", () => show(editable()), { when: "always", overFocused: true });
  });
  return (
    <If when={store.draftImages().length > 0}>
      <View
        testID="tui-draft-images"
        style={{ flexDirection: "row", columnGap: CELL_WIDTH, alignItems: "center" }}
      >
        <If when={!!selected()}>
          <ImageInspector
            store={store}
            src={source}
            close={close}
            step={gallery().length > 1 ? step : undefined}
          />
        </If>
        <Each of={store.draftImages()} key="index">
          {(image, i) => (
            <View
              style={{
                width: cells() * CELL_WIDTH,
                alignItems: image().pasted ? "flex-start" : "center",
              }}
            >
              <If when={rows() >= 2 && image().kind !== "file"}>
                <Button
                  testID={`tui-inspect-draft-${i() + 1}`}
                  accessibilityLabel={t("Preview image", "预览图片")}
                  onPress={() => selected.set(image())}
                >
                  <DraftThumbnail
                    file={image()}
                    index={i() + 1}
                    width={cells() * CELL_WIDTH}
                    height={rows() * CELL_HEIGHT}
                  />
                </Button>
              </If>
              <If when={image().pasted}>
                <Text
                  class="text-xs font-mono font-bold text-foreground"
                  style={{ height: CELL_HEIGHT, numberOfLines: 1 }}
                >
                  {truncateCells(image().pasted?.preview || image().name || "", cells())}
                </Text>
                <If when={image().pasted?.text}>
                  <Button
                    testID={`tui-show-text-${i() + 1}`}
                    focusable={false}
                    disabled={props.readOnly || store.sending()}
                    onPress={() => show(i())}
                  >
                    <Text
                      class="text-xs font-mono text-muted-foreground hover:text-foreground"
                      style={{ height: CELL_HEIGHT, numberOfLines: 1 }}
                    >
                      {cells() >= 22 ? t("Show in text box", "在文本框中显示") : t("Edit", "编辑")}
                      {i() === editable() && cells() >= 11 ? " Alt+T" : ""}
                    </Text>
                  </Button>
                </If>
              </If>
              <Button
                testID={`tui-remove-image-${i() + 1}`}
                focusable={false}
                accessibilityLabel={
                  image().kind === "file"
                    ? t(`Remove file ${i() + 1}`, `移除附件 ${i() + 1}`)
                    : t(`Remove image ${i() + 1}`, `移除图片 ${i() + 1}`)
                }
                tooltip={
                  <Tip
                    label={`${image().name ?? image().mediaType} · ${Math.ceil(image().size / 1024)} KiB`}
                  />
                }
                onPress={() => {
                  store.removeImage(i());
                  props.focus();
                }}
              >
                <Text
                  class="text-xs font-mono text-foreground"
                  style={{ height: CELL_HEIGHT, numberOfLines: 1 }}
                >
                  {image().kind === "file" && cells() >= 10
                    ? truncateCells(image().name || image().mediaType, cells() - 2) + " ×"
                    : `${cells() >= 10 ? t("Image ", "图片 ") : ""}#${i() + 1} ×`}
                </Text>
              </Button>
            </View>
          )}
        </Each>
        <If when={props.columns() - store.draftImages().length * (cells() + 1) >= 20}>
          <View>
            <If when={gallery().length > 0}>
              <Button focusable={false} onPress={() => selected.set(gallery()[0])}>
                <Text class="text-xs font-mono text-muted-foreground hover:text-foreground">
                  {t("Alt+I preview", "Alt+I 预览")}
                </Text>
              </Button>
            </If>
            <Text class="text-xs font-mono text-muted-foreground">
              {t("Alt+Del remove last", "Alt+Del 移除末项")}
            </Text>
          </View>
        </If>
      </View>
    </If>
  );
}
