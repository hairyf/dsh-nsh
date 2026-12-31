// DS-Bot e818174f1: create-bot.js, bot-settings.js CharacterGrid and avatar-library.js.
import { viewport as windowSize } from "../../../../../client/components/native/zoom";
import { cleanup, Image, reduceMotion, Scroll, signal, Text, View } from "nsh";
import { createFilePicker, FilePickerDialog } from "../../../../../client/app/ui/file-picker";
import { Button as BaseButton, ColorSwatch } from "nsh/base";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import {
  alpha,
  Button,
  colors,
  isDark,
  Press,
  Spinner,
} from "../../../../../client/components/gallery-ui";
import { readDraftFiles } from "../../../../../client/shared/prompt-images";
import type { Look } from "../../shared/creation";
import { Avatar } from "../avatar/avatar";
import { inks, shapes as DEFAULT_SHAPES, colors as DEFAULT_COLORS } from "../avatar/avatar-assets";
import { pickerShapes, pickerColors, rings } from "./create-assets";
import {
  errorStyle,
  IconButton,
  reason,
  row,
  section,
  svg,
  type CreationContext,
} from "./create-ui";
import {
  importPhotos,
  loadLibrary,
  type PhotoActions,
  type Photo,
  type Entry,
  type Report,
} from "./create-photos";

const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];
export const randomLook = (avoid: Partial<Look> = {}) => {
  const shapes = DEFAULT_SHAPES.filter((shape) => shape !== avoid.shape);
  const colors = DEFAULT_COLORS.filter((color) => color !== avoid.color);
  return { shape: pick(shapes), color: pick(colors) };
};

type Context = Pick<CreationContext, "api" | "t" | "disabled">;
type Props = Context & {
  name: string;
  look: Look;
  photo: string;
  preview?: string;
  change: (look: Look, kind?: "shape" | "color") => void;
  image: (uri: string) => void;
  error: (message: string) => void;
};
// The NSH picker supplies a File, not a DOM bitmap/canvas. Keep the original
// host-compatible encoding only when the photo already fits the wire limit.
export async function avatarImage(file: File | null | undefined, t: Context["t"]) {
  if (!file || file.size > 25 * 1024 * 1024)
    throw Error(t("请选择小于 25 MB 的图片", "Choose an image smaller than 25 MB"));
  if (file.size > 112500) throw Error(t("这张图片太大了", "That image is too large"));
  const [img] = await readDraftFiles([file]);
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const magic = String.fromCharCode(...head);
  const type = magic.startsWith("\x89PNG\r\n\x1a\n")
    ? "image/png"
    : magic.startsWith("\xff\xd8\xff")
      ? "image/jpeg"
      : /^GIF8[79]a/.test(magic)
        ? "image/gif"
        : magic.startsWith("RIFF") && magic.slice(8) === "WEBP"
          ? "image/webp"
          : "";
  if (!type || type !== img.mediaType)
    throw Error(t("请选择 PNG、JPEG、WebP 或 GIF 图片", "Choose a PNG, JPEG, WebP, or GIF image"));
  const url = `data:${type};base64,${img.data}`;
  if (url.length < 150000) return url;
  throw Error(t("这张图片太大了", "That image is too large"));
}
export function avatarPicker(api: Context["api"], t: Context["t"]) {
  const picker = createFilePicker(t);
  const picking = signal<"upload" | "library" | null>(null);
  async function images(multiple: boolean, valid: () => boolean) {
    if (picking()) return [];
    const scope = api.pickerDevice.deviceScope?.();
    picking.set(multiple ? "library" : "upload");
    try {
      return await picker.pickImages(
        { multiple, ...(multiple ? {} : { limit: 1 }), maxDimension: 160, quality: 0.9 },
        { scope, valid: () => valid() && api.pickerDevice.deviceScope?.() === scope },
      );
    } finally {
      picking.set(null);
    }
  }
  return { picker, images, picking };
}

export function AvatarLibraryPanel(
  p: Context & {
    photosPicker: ReturnType<typeof avatarPicker>;
    onPick: (entry: Entry) => void;
  },
) {
  const { api, t, photosPicker } = p;
  const actions: PhotoActions = {
    avatarLibrary: (args) => api.call("avatar-library", args),
    importAvatars: (items) => api.call("avatar-import", { items }),
  };
  const items = signal<Entry[]>([]),
    total = signal(0),
    offset = signal(0),
    busy = signal(false),
    error = signal(""),
    report = signal<Report | null>(null);
  let live = true;
  cleanup(() => {
    live = false;
    if (photosPicker.picking() === "library") photosPicker.picker.cancel();
  });
  const disabled = () => busy() || p.disabled;
  async function run(task: () => Promise<void>) {
    if (disabled()) return;
    busy.set(true);
    error.set("");
    try {
      await task();
    } catch (e) {
      if (live) error.set(reason(e));
    } finally {
      if (live) busy.set(false);
    }
  }
  async function load(from = 0, append = false) {
    const page = await loadLibrary(actions, { offset: from });
    if (!live) return;
    items.set(append ? [...items(), ...page.items] : page.items);
    total.set(page.total);
    offset.set(page.next);
  }
  void run(() => load());
  async function importFiles() {
    const files = await photosPicker.images(true, () => live && !p.disabled);
    if (!live || files.length === 0) return;
    report.set(null);
    const photos: Photo[] = [],
      failed: Report["failed"] = [];
    for (const pick of files) {
      if (!live) return;
      const name = pick.file.name;
      try {
        photos.push({ name, image: await avatarImage(pick.file, t) });
      } catch (failure) {
        failed.push({ name, message: reason(failure) });
      }
    }
    if (!live) return;
    const result = await importPhotos(photos, actions);
    if (!live) return;
    report.set({
      imported: result.imported,
      duplicates: result.duplicates,
      failed: [...failed, ...result.failed],
    });
    await load();
  }
  async function remove(entry: Entry) {
    await api.call("avatar-delete", { id: entry.id });
    if (live) await load();
  }
  return (
    <View style={{ ...section(), gap: 8, padding: 12 }}>
      <Actions>
        <Button
          size="small"
          variant="secondary"
          disabled={disabled()}
          label={t("导入照片", "Import photos")}
          onPress={() => void run(importFiles)}
        />
        <Note text={`${items().length} / ${total()}`} />
        <If when={busy()}>
          <Spinner size={14} tint={colors.muted} />
        </If>
      </Actions>
      <If when={!!error()}>
        <Text role="alert" style={errorStyle()}>
          {error()}
        </Text>
        <Button size="small" label={t("重试", "Retry")} onPress={() => void run(() => load())} />
      </If>
      <If when={!!report()}>
        <Note
          text={t(
            `已导入 ${report()?.imported.length} · 重复 ${report()?.duplicates.length} · 失败 ${report()?.failed.length}`,
            `Imported ${report()?.imported.length} · Duplicates ${report()?.duplicates.length} · Failed ${report()?.failed.length}`,
          )}
        />
        <Each of={report()?.failed ?? []}>
          {(failure) => <Note error text={failure().name + ": " + failure().message} />}
        </Each>
      </If>
      <If when={!busy() && !error() && !items().length}>
        <Note text={t("头像库中还没有照片。", "No photos in the library yet.")} />
      </If>
      <Scroll style={{ maxHeight: 210 }}>
        <View style={{ gap: 8 }}>
          <Each of={rows(items(), 4)}>
            {(line) => (
              <View style={{ ...row, gap: 8 }}>
                <Each of={line()} key={(entry) => entry.id}>
                  {(entry) => (
                    <View style={{ flex: 1, aspectRatio: 1 }}>
                      <Press
                        accessibilityLabel={entry().name}
                        disabled={disabled()}
                        onPress={() => p.onPick(entry())}
                        style={{ flex: 1 }}
                      >
                        <Image
                          src={entry().image}
                          style={{ width: "100%", height: "100%", borderRadius: 8 }}
                        />
                      </Press>
                      <View
                        style={{
                          position: "absolute",
                          top: 2,
                          right: 2,
                          backgroundColor: colors.surface,
                          borderRadius: 6,
                        }}
                      >
                        <IconButton
                          icon="Trash"
                          side={22}
                          size={14}
                          disabled={disabled()}
                          label={t(`删除 ${entry().name}`, `Delete ${entry().name}`)}
                          onPress={() => void run(() => remove(entry()))}
                        />
                      </View>
                    </View>
                  )}
                </Each>
                <Each of={Array.from({ length: 4 - line().length }, (_, i) => i)}>
                  {() => <View style={{ flex: 1 }} />}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
      <If when={offset() < total()}>
        <Button
          size="small"
          variant="ghost"
          disabled={disabled()}
          label={t("显示更多", "Show more")}
          onPress={() => void run(() => load(offset(), true))}
        />
      </If>
    </View>
  );
}
function rows<T>(list: T[], n: number) {
  return Array.from({ length: Math.ceil(list.length / n) }, (_, i) =>
    list.slice(i * n, (i + 1) * n),
  );
}
const paint = (color: string) => inks[color as keyof typeof inks][isDark() ? 1 : 0];
// Locales/zh.js: the shape name is not always the capitalized id (bloom).
const shapeLabels = [
  "鲸鱼",
  "星星",
  "月亮",
  "云朵",
  "火苗",
  "小熊",
  "小狗",
  "小猫",
  "兔子",
  "章鱼",
  "嫩芽",
  "花朵",
  "橡果",
  "圆角方",
  "软糖",
  "花生",
  "飞碟",
  "灯塔",
  "石子",
  "加号",
];
const colorLabels = ["黑", "棕", "红", "橙", "黄", "绿", "青", "蓝", "紫", "品红", "灰", "极光"];
const englishLabel = (id: string) =>
  id === "bloom" ? "Blossom" : id.charAt(0).toUpperCase() + id.slice(1);
export function CharacterGrid(
  p: Pick<Props, "look" | "photo" | "disabled" | "change"> & { t?: Props["t"]; creating?: boolean },
) {
  const prefix = () => (p.creating ? "bot-create-" : "bot-");
  const selected = (shape: string) => !p.photo && shape === p.look.shape;
  // A picker only needs the hovered model, never twenty ambient animations.
  const hovered = signal<string>();
  const active = (shape: string) => hovered() === shape && !p.disabled && !reduceMotion();
  return (
    <View style={{ gap: 10 }}>
      <Each of={rows(pickerShapes, p.creating || windowSize().width > 768 ? 5 : 4)}>
        {(line) => (
          <View style={{ ...row, gap: 4 }}>
            <Each of={line()} key={(id) => id}>
              {(shape) => (
                <BaseButton
                  testID={prefix() + "shape-" + shape()}
                  selected={selected(shape())}
                  accessibilityLabel={
                    p.t?.(shapeLabels[pickerShapes.indexOf(shape())], englishLabel(shape())) ??
                    shape()
                  }
                  disabled={p.disabled}
                  onMouseEnter={() => hovered.set(shape())}
                  onMouseLeave={() => { if (hovered() === shape()) hovered.set(undefined); }}
                  onPress={() => p.change({ ...p.look, shape: shape() }, "shape")}
                  style={{
                    flex: 1,
                    aspectRatio: 1,
                    borderRadius: 8,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
                >
                  <If when={selected(shape())}>
                    <Image
                      src={svg(rings[shape()], paint(p.look.color))}
                      style={{ position: "absolute", width: 44, height: 44 }}
                    />
                  </If>
                  <Avatar
                    target={{
                      kind: "bot",
                      id: "picker-" + shape(),
                      name: shape(),
                      color: p.look.color,
                      avatar: { shape: shape() },
                    }}
                    size={36}
                    live={active(shape())}
                    hovered={active(shape())}
                  />
                </BaseButton>
              )}
            </Each>
          </View>
        )}
      </Each>
      <View style={{ gap: 6, paddingTop: 10, borderTopWidth: 1, borderColor: colors.border }}>
        <Each of={rows(pickerColors, 6)}>
          {(line) => (
            <View style={{ ...row, gap: 6 }}>
              <Each of={line()} key={(id) => id}>
                {(color) => (
                  <View style={{ flex: 1, alignItems: "center" }}>
                    <View
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: 13,
                        borderWidth: 1,
                        alignItems: "center",
                        justifyContent: "center",
                        borderColor: p.look.color === color() ? paint(color()) : "transparent",
                      }}
                    >
                      <ColorSwatch
                        testID={prefix() + "color-" + color()}
                        accessibilityLabel={
                          p.t?.(
                            colorLabels[pickerColors.indexOf(color())],
                            englishLabel(color()),
                          ) ?? color()
                        }
                        color={paint(color())}
                        disabled={p.disabled}
                        style={{ width: 20, height: 20, borderRadius: 10 }}
                        onPress={() => p.change({ ...p.look, color: color() }, "color")}
                      />
                    </View>
                  </View>
                )}
              </Each>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
export function CharacterPicker(p: Props) {
  const { t } = p;
  const photosPicker = avatarPicker(p.api, t);
  const library = signal(false),
    uploading = signal(false);
  let live = true;
  cleanup(() => {
    live = false;
  });
  async function upload() {
    if (p.disabled || uploading()) return;
    uploading.set(true);
    p.error("");
    try {
      const [pick] = await photosPicker.images(false, () => live && !p.disabled);
      if (!pick || !live) return;
      const image = await avatarImage(pick.file, t);
      if (live) p.image(image);
    } catch (e) {
      if (live) p.error(reason(e));
    } finally {
      if (live) uploading.set(false);
    }
  }
  return (
    <View style={{ gap: 16 }}>
      <FilePickerDialog picker={photosPicker.picker} />
      <View style={{ gap: 10, alignItems: "center" }}>
        <Avatar
          target={{
            kind: "bot",
            id: "new-bot",
            name: p.name,
            color: p.look.color,
            avatar: { shape: p.look.shape, image: p.preview },
          }}
          size={88}
          testID="bot-create-preview-avatar"
          live={true}
        />
        <Text
          testID="bot-create-preview-name"
          style={{
            numberOfLines: 1,
            fontSize: 17,
            lineHeight: 24,
            fontWeight: "500",
            color: colors.text,
          }}
        >
          {p.name}
        </Text>
      </View>
      <View style={{ ...section(), padding: 12, gap: 10 }}>
        <CharacterGrid {...p} creating />
        <View style={{ ...row, gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
          <Button
            size="small"
            variant="secondary"
            disabled={p.disabled}
            testID="bot-create-shuffle"
            label={t("随机", "Shuffle")}
            onPress={() => p.change(randomLook(p.look))}
          />
          <Button
            size="small"
            variant="secondary"
            disabled={p.disabled || uploading()}
            testID="bot-create-upload"
            label={p.photo ? t("更换照片", "Replace photo") : t("上传照片", "Upload photo")}
            onPress={upload}
          />
          <Button
            size="small"
            variant="secondary"
            disabled={p.disabled}
            testID="bot-create-library"
            label={t("头像库", "Library")}
            onPress={() => library.set(!library())}
          />
          <If when={!!p.photo}>
            <Button
              size="small"
              variant="secondary"
              disabled={p.disabled}
              label={t("移除照片", "Remove photo")}
              onPress={() => p.image("")}
            />
          </If>
        </View>
      </View>
      <If when={library()}>
        <AvatarLibraryPanel
          api={p.api}
          photosPicker={photosPicker}
          t={t}
          disabled={p.disabled}
          onPick={(entry) => {
            p.image(entry.image);
            library.set(false);
          }}
        />
      </If>
    </View>
  );
}
