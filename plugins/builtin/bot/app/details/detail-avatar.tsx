// ds-bot/src/client/bot-settings.js AvatarEditor. CharacterGrid and the photo
// import path are shared with create-bot.js just as in the original plugin.
import { cleanup, Image, Scroll, signal, View, windowSize } from "nsh";
import { FilePickerDialog } from "../../../../../client/app/ui/file-picker";
import { pencil } from "./detail-data";
import { Button as BaseButton, Popover } from "nsh/base";
import {
  Button,
  colors,
  popupSurface,
  Segmented,
} from "../../../../../client/components/gallery-ui";
import type { JsonValue } from "../../../../../client/shared/contracts/models";
import { Avatar, lookOf } from "../avatar/avatar";
import {
  CharacterGrid,
  AvatarLibraryPanel,
  avatarImage,
  avatarPicker,
} from "../creation/create-look";
import type { ChatProps } from "../contracts";
export function AvatarEditor(p: {
  chat: ChatProps;
  disabled: boolean;
  run: (action: () => Promise<unknown>) => void;
}) {
  const { t, api } = p.chat;
  const photosPicker = avatarPicker(api, t);
  const bot = () => p.chat.target,
    room = bot().kind === "room";
  const look = () => lookOf(bot());
  const tab = signal(room || look().image ? "upload" : "bot"),
    open = signal(false);
  let closed = false;
  cleanup(() => {
    closed = true;
  });
  const save = (patch: Record<string, JsonValue>) => api.update(bot(), patch);
  const savePhoto = (image: string) =>
    room ? save({ avatar: { image } }) : save({ avatar: { ...bot().avatar, image } });
  const reset = () => (room ? save({ avatar: null }) : save({ avatar: null, color: null }));
  const remove = () =>
    room ? reset() : save({ avatar: bot().avatar?.shape ? { shape: bot().avatar!.shape! } : null });
  async function upload() {
    const [file] = await photosPicker.images(false, () => !closed && open() && !p.chat.readOnly);
    if (!file || closed || !open()) return;
    const image = await avatarImage(file.file, t);
    if (!closed && open() && !p.chat.readOnly) await savePhoto(image);
  }
  return (
    <Popover
      placement="bottom"
      align="start"
      offset={5}
      margin={10}
      open={open()}
      // Desktop file dialogs take focus, which NSH reports as an outside press.
      closeOnPressOutside={!photosPicker.picking()}
      onOpenChange={({ open: show }) => {
        if (show && p.disabled) return;
        if (show) tab.set(room || look().image ? "upload" : "bot");
        open.set(show);
      }}
      trigger={
        <BaseButton
          testID="bot-edit-avatar"
          accessibilityLabel={
            room ? t("编辑群头像", "Edit group avatar") : t("编辑 Bot 头像", "Edit Bot avatar")
          }
          disabled={p.chat.readOnly}
          style={{ width: 64, height: 64 }}
        >
          <Avatar target={bot()} team={p.chat.team} size={64} main={false} />
          <If when={!p.chat.readOnly}>
            <View
              style={{
                position: "absolute",
                bottom: 0,
                right: 0,
                backgroundColor: colors.surface,
                borderRadius: 10,
                padding: 3,
              }}
            >
              <Image src={pencil(colors.muted)} style={{ width: 13, height: 13 }} />
            </View>
          </If>
        </BaseButton>
      }
      popupStyle={{
        ...popupSurface(),
        width: Math.min(332, windowSize().width - 20),
        maxHeight: windowSize().height - 48,
        overflow: "hidden",
      }}
    >
      <Scroll
        style={{ flexShrink: 1, maxHeight: windowSize().height - 52 }}
        contentStyle={{ padding: 10 }}
      >
        <View style={{ gap: 12 }}>
          <FilePickerDialog picker={photosPicker.picker} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Segmented
              options={[
                ...(room ? [] : [{ value: "bot", label: "Bot" }]),
                { value: "upload", label: t("上传", "Upload") },
                { value: "library", label: t("图库", "Library") },
              ]}
              value={tab()}
              onChange={(value) => tab.set(value)}
            />
            <Button
              size="small"
              variant="ghost"
              disabled={p.disabled}
              label={t("重置", "Reset")}
              onPress={() => p.run(reset)}
            />
          </View>
          <If when={tab() === "bot"}>
            <CharacterGrid
              t={t}
              look={look()}
              photo={look().image ?? ""}
              disabled={p.disabled}
              change={(next, kind) =>
                p.run(() =>
                  kind === "shape"
                    ? save({ avatar: { shape: next.shape } })
                    : save({ color: next.color }),
                )
              }
            />
          </If>
          <If when={tab() === "upload"}>
            <If when={!!look().image}>
              <Avatar target={bot()} team={p.chat.team} size={64} main={false} />
            </If>
            <Button
              variant="secondary"
              disabled={p.disabled}
              label={look().image ? t("替换", "Replace") : t("浏览文件", "Browse files")}
              onPress={() => p.run(upload)}
            />
            <If when={!!look().image}>
              <Button
                variant="ghost"
                disabled={p.disabled}
                label={t("移除照片", "Remove photo")}
                onPress={() => p.run(remove)}
              />
            </If>
          </If>
          <If when={open() && tab() === "library"}>
            <AvatarLibraryPanel
              api={api}
              photosPicker={photosPicker}
              t={t}
              disabled={p.disabled}
              onPick={(entry) => p.run(() => savePhoto(entry.image))}
            />
          </If>
        </View>
      </Scroll>
    </Popover>
  );
}
