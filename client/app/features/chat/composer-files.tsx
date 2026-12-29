import { Button as BaseButton } from "nsh/base";
import { cleanup, computed, linkedSignal, Text, View, type InputRef, type PasteEvent, type ViewProps } from "nsh";
import { createFilePicker } from "../../ui/file-picker";
import fs from "fs/promises";
import { buttonLook, colors, Icon, toastText, toastTitle } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { attachPastedText, IMAGE_COUNT, IMAGE_LIMIT, readDraftFiles, type DraftImage } from "../../../shared/prompt-images";
import { Thumbnail } from "./attachments";
import { fileOpener } from "../../../components/file-opener";

// Only native paste and drop events grant access to these exact local files.
// Never interpret text, HTML, or remote transcript content as a path.
async function localFile(uri: string) {
  const url = new URL(uri);
  if (url.protocol !== "file:" || url.host || url.search || url.hash) throw new Error("file/path");
  const path = decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, "$1");
  if (/^[/\\]{2}|\\|\0/.test(path)) throw new Error("file/path");
  const stat = await fs.stat(path);
  if (!stat.isFile() || stat.size > IMAGE_LIMIT) throw new Error("image/too-large");
  return new File([await fs.readFile(path)], path.split("/").pop()!);
}

export function composerFiles(store: DshStore, field: () => InputRef | undefined) {
  const zh = () => store.settings().lang === "zh-CN";
  const picker = createFilePicker((cn, en) => zh() ? cn : en);
  // Switching drafts always replaces the transcript; streaming in the same
  // generation must not cancel a pending attachment.
  const generation = computed(() => {
    store.transcript?.(); store.runtime?.(); store.starting?.();
    return store.draftGeneration?.();
  });
  const pending = linkedSignal<number | null>(() => { generation(); store.deviceScope?.(); return null; });
  const loading = () => pending() !== null;
  let serial = 0;
  let disposed = false;
  cleanup(() => { disposed = true; });
  async function add(get: (limit: number, valid: () => boolean) => Promise<File[]>) {
    if (disposed || loading() || store.sending?.()) return;
    const key = ++serial, draft = store.draftGeneration?.(), device = store.deviceScope?.();
    if (draft === undefined || !device) return;
    const current = () => !disposed && pending() === key && store.draftGeneration?.() === draft && store.deviceScope?.() === device;
    pending.set(key);
    try {
      const limit = IMAGE_COUNT - store.draftImages().length;
      if (limit <= 0) throw new Error("image/count");
      const files = await get(limit, current);
      if (!files.length || !current()) return;
      const attachments = await readDraftFiles(files, store.draftImages(), data => {
        if (!current()) throw new Error("draft/expired");
        return store.request("clipboard/convertBitmap", { data });
      });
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
      const refocus = current();
      if (!disposed && pending() === key) pending.set(null);
      if (refocus) field()?.focus();
    }
  }
  const pick = () => void add(async (limit, valid) => {
    const picked = await picker.pickFiles({ multiple: true, limit, maxSize: IMAGE_LIMIT }, { scope: store.deviceScope?.(), valid });
    return picked.map(({ file }) => {
      if (!file) throw new Error("image/too-large");
      return file;
    });
  });
  function attach(files: File[], uris: string[], tooLarge: boolean) {
    void add(async limit => {
      if (tooLarge) throw new Error("image/too-large");
      if (files.length + uris.length > limit) throw new Error("image/count");
      return [...files, ...await Promise.all(uris.map(localFile))];
    });
  }
  const paste = ({ files, uris, tooLarge, text }: PasteEvent) => {
    if (files.length || uris.length || tooLarge.length) attach(files, uris, !!tooLarge.length);
    else if (text && !attachPastedText(store, text)) field()?.insertText(text);
  };
  const drop: NonNullable<ViewProps["onFileDrop"]> = ({ files, uris }) => {
    if (!files.length && !uris.length) return;
    const readable = files.flatMap(entry => entry.file ? [entry.file] : []);
    attach(readable, uris, readable.length !== files.length);
  };
  function showText(index: number) {
    const text = store.draftImages()[index]?.pasted?.text;
    const input = field();
    if (!text || !input) return;
    input.insertText(text);
    store.removeImage(index);
    input.focus();
  }
  return { picker, loading, pick, paste, drop, showText, pasteLimit: 16 * 1024 * 1024 };
}

export function DraftFiles(p: { store: DshStore; showText?: (index: number) => void }) {
  const { store } = p;
  const opener = fileOpener(store);
  const preview = (draft: DraftImage) => {
    const { name, mediaType, data } = draft;
    if (name) opener?.open({ name, draft, request: { name, mediaType, data } });
  };
  const zh = () => store.settings().lang === "zh-CN";
  const showLabel = () => zh() ? "在文本框中显示" : "Show in text box";
  const textLabel = () => zh() ? "粘贴的文本" : "Pasted text";
  return <If when={store.draftImages().length > 0}>
    <View testID="draft-files" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, padding: 8 }}>
      <Each of={store.draftImages()} key="index">{(file, index) => (
        <View testID={`draft-file-${index()}`}>
          <If when={file().kind === "file"} else={
            <Thumbnail src={`data:${file().mediaType};base64,${file().data}`} name={file().name || file().mediaType}
              width={76} height={64} testID={`draft-thumbnail-${index()}`} />
          }>
            <If when={file().pasted} else={
              <BaseButton testID={"draft-preview-" + index()} accessibilityLabel={file().name}
                {...buttonLook("secondary", { style: { maxWidth: 190, height: 64 } })}
                disabled={!opener} onPress={() => preview(file())}>
                <Icon name="file" size={20} tint={colors.muted} />
                <Text style={{ flexShrink: 1, fontSize: 13, color: colors.text, numberOfLines: 2 }}>{file().name}</Text>
              </BaseButton>
            }>
              <BaseButton testID={`draft-pasted-text-${index()}`}
                accessibilityLabel={file().pasted?.text ? showLabel() : textLabel()}
                disabled={!file().pasted?.text && !opener}
                {...buttonLook("secondary", { style: { width: 190, height: 56 } })}
                onPress={() => file().pasted?.text ? p.showText?.(index()) : preview(file())}>
                <Icon name="document" size={20} tint={colors.muted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ ...toastTitle(), numberOfLines: 1 }}>{file().pasted?.preview || file().name}</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                    <Text style={toastText()}>{file().pasted?.text ? showLabel() : textLabel()}</Text>
                    <If when={file().pasted?.text}><Icon name="chevron" size={12} tint={colors.muted} /></If>
                  </View>
                </View>
              </BaseButton>
            </If>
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
