import { ChatLayout } from "./layout";
import { Button as BaseButton } from "nsh/base";
import {
  cleanup,
  computed,
  linkedSignal,
  Text,
  View,
  type InputRef,
  type PasteEvent,
  type ViewProps,
} from "nsh";
import { createFilePicker } from "../../ui/file-picker";
import { buttonLook, colors, Icon, Tip, toastText, toastTitle } from "../../../components/gallery-ui/index";
import { readDroppedFiles } from "../../../shared/file-drop";
import type { DshStore } from "../../../shared/app-store";
import { attachPastedText, IMAGE_COUNT, IMAGE_LIMIT, type DraftImage } from "../../../shared/prompt-images";
import { Thumbnail } from "./attachments";
import { fileOpener } from "../../../components/file-opener";

export interface AttachmentDraft {
  draftGeneration(): unknown;
  draftImages(): readonly DraftImage[];
  attachImages(files: DraftImage[]): void;
  removeImage(index: number): void;
  sending(): boolean;
  workspace?: () => string;
}

export function composerFiles(
  store: DshStore,
  field: () => InputRef | undefined,
  target: AttachmentDraft = store,
) {
  const zh = () => store.settings().lang === "zh-CN";
  const picker = createFilePicker((cn, en) => zh() ? cn : en);
  // Switching drafts always replaces the transcript; streaming in the same
  // generation must not cancel a pending attachment.
  const generation = computed(() => {
    if (target === store) {
      store.transcript?.();
      store.runtime?.();
      store.starting?.();
    }
    return target.draftGeneration?.();
  });
  const pending = linkedSignal<number | null>(() => { generation(); store.deviceScope?.(); return null; });
  const loading = () => pending() !== null;
  let serial = 0;
  let disposed = false;
  cleanup(() => { disposed = true; });
  async function add(get: (limit: number, valid: () => boolean) => Promise<File[]>, uris: string[] = []) {
    if (disposed || loading() || target.sending?.()) return;
    const key = ++serial,
      draft = target.draftGeneration?.(),
      device = store.deviceScope?.();
    if (draft === undefined || !device) return;
    const current = () =>
      !disposed &&
      pending() === key &&
      target.draftGeneration?.() === draft &&
      store.deviceScope?.() === device &&
      !target.sending?.();
    pending.set(key);
    try {
      const limit = IMAGE_COUNT - target.draftImages().length;
      if (limit <= 0) throw new Error("image/count");
      const files = await get(limit, current);
      if ((!files.length && !uris.length) || !current()) return;
      const attachments = await readDroppedFiles(
        store,
        files,
        uris,
        current,
        target.draftImages(),
        target.workspace?.(),
      );
      if (current()) target.attachImages(attachments);
    } catch (error) {
      if (!current()) return;
      const reason = error instanceof Error ? error.message : "";
      const message = reason === "file/remote-folder" ? (zh() ? "只能在本机工作区引用本地文件夹。" : "Local folders can only be referenced in a local workspace.")
        : reason === "image/unsupported" ? (zh() ? "图片请使用 PNG、JPEG、GIF 或 WebP 格式。" : "Use PNG, JPEG, GIF or WebP images.")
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
    void add(async () => {
      if (tooLarge) throw new Error("image/too-large");
      return files;
    }, uris);
  }
  const paste = ({ files, uris, tooLarge, text }: PasteEvent) => {
    if (target.sending?.()) return;
    if (files.length || uris.length || tooLarge.length) attach(files, uris, !!tooLarge.length);
    else if (text && !attachPastedText(target, text)) field()?.insertText(text);
  };
  const drop: NonNullable<ViewProps["onFileDrop"]> = ({ files = [], uris = [], links = [] }) => {
    if (target.sending?.()) return;
    if (links.length) {
      field()?.insertText(links.join(" "));
      field()?.focus();
    }
    if (!files.length && !uris.length) return;
    const readable = files.flatMap(entry => entry.file ? [entry.file] : []);
    attach(readable, uris, readable.length !== files.length);
  };
  function showText(index: number) {
    if (target.sending?.()) return;
    const text = target.draftImages()[index]?.pasted?.text;
    const input = field();
    if (!text || !input) return;
    input.insertText(text);
    target.removeImage(index);
    input.focus();
  }
  return { picker, loading, pick, paste, drop, showText, pasteLimit: 16 * 1024 * 1024 };
}

export function DraftFiles(p: {
  store: DshStore;
  target?: AttachmentDraft;
  showText?: (index: number) => void;
}) {
  const { store } = p;
  const desktop = ChatLayout() === "desktop";
  const target = p.target ?? store;
  const opener = p.target ? undefined : fileOpener(store);
  const preview = (draft: DraftImage) => {
    const { name, mediaType, data } = draft;
    if (name) opener?.open({ name, draft, request: { name, mediaType, data } });
  };
  const zh = () => store.settings().lang === "zh-CN";
  const showLabel = () => (zh() ? "在文本框中显示" : "Show in text box");
  const textLabel = () => (zh() ? "粘贴的文本" : "Pasted text");
  return (
    <If when={target.draftImages().length > 0}>
      <View
        testID="draft-files"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "flex-start",
          gap: 10,
          padding: 8,
        }}
      >
        <Each of={target.draftImages()} key="index">
          {(file, index) => (
            <View testID={`draft-file-${index()}`}>
              <If
                when={file().kind === "file"}
                else={
                  <Thumbnail
                    src={`data:${file().mediaType};base64,${file().data}`}
                    name={file().name || file().mediaType}
                    width={76}
                    height={64}
                    testID={`draft-thumbnail-${index()}`}
                  />
                }
              >
                <If
                  when={file().pasted}
                  else={
                    <BaseButton
                      testID={(file().directory ? "draft-folder-" : "draft-preview-") + index()}
                      accessibilityLabel={file().directory || file().name}
                      tooltip={<Tip label={file().directory || file().name || ""} />}
                      {...buttonLook("secondary", {
                        style: {
                          maxWidth: 190,
                          height: "auto",
                          minHeight: desktop ? 36 : 44,
                          paddingVertical: 6,
                        },
                      })}
                      disabled={!opener || !!file().directory}
                      onPress={() => preview(file())}
                    >
                      <Icon
                        name={file().directory ? "folder" : "file"}
                        size={20}
                        tint={colors.muted}
                      />
                      <Text
                        style={{
                          flexShrink: 1,
                          fontSize: 13,
                          color: colors.text,
                          numberOfLines: 2,
                        }}
                      >
                        {file().name}
                      </Text>
                    </BaseButton>
                  }
                >
                  <BaseButton
                    testID={`draft-pasted-text-${index()}`}
                    accessibilityLabel={file().pasted?.text ? showLabel() : textLabel()}
                    disabled={target.sending?.() || (!file().pasted?.text && !opener)}
                    {...buttonLook("secondary", { style: { width: 190, height: 56 } })}
                    onPress={() => (file().pasted?.text ? p.showText?.(index()) : preview(file()))}
                  >
                    <Icon name="document" size={20} tint={colors.muted} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ ...toastTitle(), numberOfLines: 1 }}>
                        {file().pasted?.preview || file().name}
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                        <Text style={toastText()}>
                          {file().pasted?.text ? showLabel() : textLabel()}
                        </Text>
                        <If when={file().pasted?.text}>
                          <Icon name="chevron" size={12} tint={colors.muted} />
                        </If>
                      </View>
                    </View>
                  </BaseButton>
                </If>
              </If>
              <BaseButton
                testID={`draft-remove-${index()}`}
                disabled={target.sending?.()}
                hitSlop={5}
                accessibilityLabel={
                  store.settings().lang === "zh-CN" ? "移除附件" : "Remove attachment"
                }
                onPress={() => target.removeImage(index())}
                style={{
                  position: "absolute",
                  top: -5,
                  right: -5,
                  width: 20,
                  height: 20,
                  borderRadius: 10,
                  backgroundColor: colors.text,
                  justifyContent: "center",
                  alignItems: "center",
                  cursor: "pointer",
                }}
              >
                <Icon name="close" size={12} tint={colors.surface} />
              </BaseButton>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
