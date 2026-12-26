import { Button as BaseButton } from "nsh/base";
import { cleanup, Picker, signal, Text, View, type InputRef, type PasteEvent } from "nsh";
import fs from "fs/promises";
import { colors, Icon } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { IMAGE_COUNT, IMAGE_LIMIT, readDraftFiles } from "../../../shared/prompt-images";
import { Thumbnail } from "./attachments";

// Only the native paste event grants access to these exact local files.
// Never interpret text, HTML, or remote transcript content as a path.
async function pastedFile(uri: string) {
  const url = new URL(uri);
  if (url.protocol !== "file:" || url.host || url.search || url.hash) throw new Error("file/path");
  const path = decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, "$1");
  const stat = await fs.stat(path);
  if (!stat.isFile() || stat.size > IMAGE_LIMIT) throw new Error("image/too-large");
  return new File([await fs.readFile(path)], path.split("/").pop()!);
}

export function composerFiles(store: DshStore, field: () => InputRef | undefined) {
  const loading = signal(false);
  let disposed = false;
  cleanup(() => { disposed = true; });
  const zh = () => store.settings().lang === "zh-CN";
  async function add(get: (limit: number) => Promise<File[]>) {
    if (disposed || loading() || store.sending()) return;
    const generation = store.draftGeneration();
    const current = () => !disposed && generation === store.draftGeneration();
    loading.set(true);
    try {
      const limit = IMAGE_COUNT - store.draftImages().length;
      if (!limit) throw new Error("image/count");
      const files = await get(limit);
      if (!files.length || !current()) return;
      const attachments = await readDraftFiles(files, store.draftImages(), data => store.request("clipboard/convertBitmap", { data }));
      if (current()) store.attachImages(attachments);
    } catch (error) {
      if (!current()) return;
      const reason = error instanceof Error ? error.message : "";
      const message = reason === "image/unsupported" ? (zh() ? "图片请使用 PNG、JPEG、GIF 或 WebP 格式。" : "Use PNG, JPEG, GIF or WebP images.")
        : reason === "image/memory" ? (zh() ? "草稿附件过多，请先移除其他会话的附件。" : "Remove attachments from other drafts to free space.")
        : reason.startsWith("image/") ? (zh() ? "最多 4 个附件，每个不超过 5 MB，合计不超过 10 MB，不能是空文件。" : "Up to 4 non-empty files, 5 MB each and 10 MB total.")
        : (zh() ? "无法读取附件，请重新选择文件。" : "Could not read the attachment. Choose the file again.");
      store.showNotice("DSH", message, "warning");
    } finally {
      if (!disposed) loading.set(false);
      if (current()) field()?.focus();
    }
  }
  const pick = () => void add(async limit => {
    const picked = await Picker.pickFiles({ multiple: true, limit, maxSize: IMAGE_LIMIT });
    return picked.map(({ file }) => {
      if (!file) throw new Error("image/too-large");
      return file;
    });
  });
  const paste = (event: PasteEvent) => {
    const { files, uris, tooLarge, text } = event;
    if (!files.length && !uris.length && !tooLarge.length) {
      if (text) field()?.insertText(text);
      return;
    }
    void add(async limit => {
      if (tooLarge.length) throw new Error("image/too-large");
      if (files.length + uris.length > limit) throw new Error("image/count");
      return [...files, ...await Promise.all(uris.map(pastedFile))];
    });
  };
  return { loading, pick, paste, pasteLimit: 16 * 1024 * 1024 };
}

export function DraftFiles(p: { store: DshStore }) {
  const { store } = p;
  return <If when={store.draftImages().length > 0}>
    <View testID="draft-files" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 8 }}>
      <Each of={store.draftImages()} key="index">{(file, index) => (
        <View testID={`draft-file-${index()}`}>
          <If when={file().kind === "file"} else={
            <Thumbnail src={`data:${file().mediaType};base64,${file().data}`} name={file().name || file().mediaType}
              width={76} height={64} testID={`draft-thumbnail-${index()}`} />
          }>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 190, height: 64,
              paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border }}>
              <Icon name="file" size={20} tint={colors.muted} />
              <Text style={{ flexShrink: 1, fontSize: 13, color: colors.text, numberOfLines: 2 }}>{file().name}</Text>
            </View>
          </If>
          <BaseButton testID={`draft-remove-${index()}`} hitSlop={5}
            accessibilityLabel={store.settings().lang === "zh-CN" ? "移除附件" : "Remove attachment"}
            onPress={() => store.removeImage(index())}
            style={{ position: "absolute", top: -5, right: -5, width: 20, height: 20, borderRadius: 10,
              backgroundColor: colors.text, justifyContent: "center", alignItems: "center", cursor: "pointer" }}>
            <Icon name="close" size={12} tint={colors.surface} />
          </BaseButton>
        </View>
      )}</Each>
    </View>
  </If>;
}
