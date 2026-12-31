// DS Bot a6b1ddc, client/{voice,icons,icons-more}.js, Apache-2.0. Copyright 2026 Fei2411 and contributors.
import { cleanup, effect, Image, View, Scroll, windowSize } from "nsh";
import { Button as NativeButton } from "nsh/base";
import {
  alpha,
  Button,
  colors,
  focusRing,
  hovered,
  pressFade,
  radius,
  roundButtonLook,
  Status,
  Tip,
} from "../../../../../client/components/gallery-ui";
import { buttonLook } from "../../../../../client/components/gallery-ui/look/button";
import { SpeechWaveform } from "../../../../../client/components/native/speech-waveform";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import { Choice } from "../../../../../client/app/features/providers/controls";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { inputBundle, type Engine, type Mode, type VoiceStatus } from "../../shared/live/types";
import { liveInput, providerDestination } from "../../shared/live/services";
import type { ChatProps } from "../contracts";
import type { LiveDraft } from "./draft";
import { voiceStatus } from "./status";
import { liveController } from "./controller";
import { engines, modes, voiceSetup } from "./settings";
export { liveSettings } from "./settings";

function waveIcon(tint: string) {
  const bars = [
    [3, 7.5, 5],
    [6.5, 4.5, 11],
    [10, 2.5, 15],
    [13.5, 5.5, 9],
    [17, 8, 4],
  ]
    .map(([x, y, height]) => `<rect x="${x - 1}" y="${y}" width="2" height="${height}" rx="1"/>`)
    .join("");
  return (
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="${tint}">${bars}</svg>`,
    )
  );
}

function microphoneIcon(muted: boolean, tint: string) {
  const glyph = muted
    ? '<path d="M3 3l14 14M7.5 7.5V5.5a2.5 2.5 0 0 1 5 0v4.2M12.5 11.8a2.5 2.5 0 0 1-4.8-.6M4.5 9.5a5.5 5.5 0 0 0 8.2 4.8M15.2 11.1c.2-.5.3-1 .3-1.6M10 15v2.5"/>'
    : `<rect x="7" y="2.5" width="6" height="10" rx="3" fill="${tint}" stroke="none"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5"/>`;
  return (
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="${tint}" stroke-width="1.6" stroke-linecap="round">${glyph}</svg>`,
    )
  );
}

export function liveAction(chat: ChatProps, draft: LiveDraft) {
  const { t } = chat;
  const label = () =>
    draft.opened() ? t("结束实时语音", "End live voice") : t("实时语音", "Live voice");
  return {
    visible() {
      const version = chat.team.releaseNotes?.current;
      return (
        chat.target.kind === "bot" &&
        !chat.readOnly &&
        !chat.suspended?.() &&
        !!draft.owner() &&
        (!version || !/^v?0\.[0-4]\./.test(version))
      );
    },
    render: () => (
      <NativeButton
        testID="bot-live-voice"
        accessibilityLabel={label()}
        tooltip={<Tip label={label()} />}
        selected={draft.opened()}
        {...roundButtonLook("secondary", { size: 36 })}
        onPress={() => draft.opened.set(!draft.opened())}
      >
        <Image
          src={waveIcon(draft.opened() ? colors.danger : colors.text)}
          style={{ width: 18, height: 18 }}
        />
      </NativeButton>
    ),
  };
}

type PanelProps = {
  chat: ChatProps;
  draft: LiveDraft;
  open: { (): boolean; set(value: boolean): void };
  close: () => void;
};
export function LiveVoice(p: PanelProps) {
  const { store, api, t } = p.chat;
  const state = voiceStatus(store, api, t);
  return (
    <View style={{ paddingHorizontal: 8, paddingBottom: 6, gap: 6 }}>
      <If when={!state.status()}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <View style={{ flex: 1 }}>
            <Note text={t("实时语音", "Live voice")} />
          </View>
          <Tool name="close" label={t("关闭", "Close")} testID="bot-live-end" onPress={p.close} />
        </View>
      </If>
      <If when={!!state.error()}>
        <Actions>
          <Note error text={state.error()} />
          <Button
            variant="secondary"
            label={t("重试", "Retry")}
            size="small"
            onPress={() => void state.request()}
            disabled={state.pending()}
          />
        </Actions>
      </If>
      <If when={!!state.status()}>
        <Controls {...p} status={state.status()!} pending={state.pending()} save={state.request} />
      </If>
    </View>
  );
}

function Controls(
  p: PanelProps & {
    status: VoiceStatus;
    pending: boolean;
    save: ReturnType<typeof voiceStatus>["request"];
  },
) {
  const { t, store, openSettings } = p.chat;
  const call = liveController(p.chat, p.draft, () => p.status);
  const prefs = () => p.status.prefs;
  const setup = () => voiceSetup(t, p.status);
  const provider = () => {
    const engine = prefs().liveEngine;
    return engine === "cascade" ? undefined : p.status.realtime[engine];
  };
  const needsInput = () => call.standard() && !liveInput(store)?.ready();
  const unavailable = () =>
    !call.standard() && (!provider()?.configured || !p.status.realtime.wsRelay);
  const selected = () => engines(t).find((v) => v.value === prefs().liveEngine)!.label;
  const labels = {
    ready: t("准备通话", "Ready"),
    connecting: t("连接中…", "Connecting…"),
    listening: t("正在聆听", "Listening"),
    thinking: t("思考中…", "Thinking…"),
    speaking: t("正在讲话", "Speaking"),
    muted: t("已静音", "Muted"),
    transcribing: t("转写中…", "Transcribing…"),
    idle: t("等待输入", "Ready"),
  };
  const ptt = { size: "small" as const, selected: call.pressed };
  const go = (destination: Parameters<NonNullable<typeof openSettings>>[0]) => {
    p.close();
    openSettings?.(destination);
  };
  const holdingDisabled = () =>
    call.phase() === "transcribing" || (call.phase() === "connecting" && !call.pressed());
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  queueMicrotask(() => {
    if (disposed) return;
    if (unavailable() || needsInput() || p.draft.blocked()) p.open.set(true);
    else void call.start();
  });
  effect(() => {
    if (call.error())
      queueMicrotask(() => {
        if (!disposed) p.open.set(true);
      });
  });
  const phase = () => labels[call.muted() ? "muted" : call.phase()];
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <NativeButton
          testID="bot-live-bar"
          class="group rounded-md transition-opacity duration-150 motion-reduce:transition-none"
          activeStyle={pressFade}
          focusVisibleStyle={focusRing(-2)}
          expanded={p.open()}
          accessibilityLabel={phase()}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 8,
            height: 34,
          }}
          onPress={() => p.open.set(!p.open())}
        >
          <View
            testID="bot-live-hover"
            accessibilityElementsHidden
            class="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-150 ease-out motion-reduce:transition-none"
            style={{
              pointerEvents: "none",
              borderRadius: radius.md,
              backgroundImage: `linear-gradient(90deg, ${hovered().backgroundColor} 64%, ${alpha(colors.text, 0)} 100%)`,
            }}
          />
          <Status tone={call.muted() ? "warn" : "accent"} label={phase()} />
          <If when={call.active()}>
            <SpeechWaveform levels={call.levels()} />
          </If>
        </NativeButton>
        <If when={call.active() && call.handsFree()}>
          <Tool
            name="volume-off"
            renderIcon={({ size, tint }) => (
              <Image
                src={microphoneIcon(call.muted(), tint)}
                style={{ width: size, height: size }}
              />
            )}
            testID="bot-live-mute"
            disabled={call.phase() === "connecting"}
            selected={call.muted()}
            label={call.muted() ? t("取消静音", "Unmute") : t("静音", "Mute")}
            onPress={call.mute}
          />
        </If>
        <If when={call.active() && !call.handsFree()}>
          <NativeButton
            testID="bot-live-hold"
            disabled={holdingDisabled()}
            accessibilityLabel={
              call.pressed() ? t("松开结束", "Release to finish") : t("按住说话", "Hold to talk")
            }
            {...buttonLook("secondary", ptt)}
            onPressDown={() => call.hold(true)}
            onPressUp={() => call.hold(false)}
          >
            <Image src={microphoneIcon(false, colors.text)} style={{ width: 16, height: 16 }} />
          </NativeButton>
        </If>
        <Tool name="close" testID="bot-live-end" label={t("挂断", "Hang up")} onPress={p.close} />
      </View>
      <If when={p.open()}>
        <If when={!call.active()}>
          <Actions>
            <Choice
              settings
              label={t("实时语音引擎", "Live voice engine")}
              items={engines(t).map(({ label, value }) => ({ title: label, value }))}
              value={prefs().liveEngine}
              disabled={p.pending}
              change={(value) => void p.save({ liveEngine: value as Engine })}
            />
            <Choice
              settings
              label={t("输入模式", "Input mode")}
              items={modes(t).map(({ label, value }) => ({ title: label, value }))}
              value={prefs().liveInputMode}
              disabled={p.pending}
              change={(value) => void p.save({ liveInputMode: value as Mode })}
            />
            <If when={!!openSettings}>
              <Tool
                name="controls"
                label={t("语音设置", "Voice settings")}
                testID="bot-live-settings"
                onPress={() => go("plugin:ds-bot:live")}
              />
            </If>
          </Actions>
          <If when={!!call.error()}>
            <Note error text={call.error()} />
          </If>
          <If when={unavailable()}>
            <Note
              error
              text={
                !p.status.realtime.wsRelay
                  ? t(
                      "当前设备无法中继实时语音。",
                      "Live voice relay is unavailable on this device.",
                    )
                  : setup().detail
              }
            />
          </If>
          <If when={!unavailable() && !needsInput()}>
            <Note
              text={
                call.standard()
                  ? liveInput(store)?.provider()?.location === "cloud"
                    ? t(
                        "使用云端识别。转写追加到草稿，由你发送。",
                        "Cloud recognition. You send the transcript from your draft.",
                      )
                    : t("转写追加到草稿，由你发送。", "You send the transcript from your draft.")
                  : t("通话音频由 " + selected() + " 处理。", selected() + " processes call audio.")
              }
            />
          </If>
          <Actions>
            <If when={needsInput() && !!openSettings}>
              <Button
                size="small"
                label={t("配置语音输入", "Set up voice input")}
                onPress={() => go(`configuration:${inputBundle}`)}
              />
            </If>
            <If when={provider()?.configured === false && !!openSettings}>
              <Button
                size="small"
                testID="bot-live-configure"
                label={setup().label}
                onPress={() => go(providerDestination(store, setup().id))}
              />
            </If>
            <If
              when={!unavailable() && !needsInput()}
              else={
                <Button
                  size="small"
                  label={t("重新检测", "Check again")}
                  variant="secondary"
                  disabled={p.pending}
                  onPress={() => {
                    void liveInput(store)?.refresh();
                    void p.save();
                  }}
                />
              }
            >
              <Button
                label={call.error() ? t("重试", "Retry") : t("开始通话", "Start call")}
                size="small"
                testID="bot-live-start"
                disabled={p.pending || p.draft.blocked()}
                onPress={call.start}
              />
            </If>
          </Actions>
        </If>
        <If when={call.active()}>
          <Note text={selected()} />
          <If when={!!call.transcript() || !!call.reply()}>
            <Scroll style={{ maxHeight: Math.min(118, windowSize().height * 0.16) }}>
              <If when={!!call.transcript()}>
                <Note text={t("我：", "Me: ") + call.transcript()} />
              </If>
              <If when={!!call.reply()}>
                <Note text={p.chat.target.name + " · " + call.reply()} />
              </If>
            </Scroll>
          </If>
          <Actions>
            <If when={call.standard() && call.handsFree() && call.phase() === "listening"}>
              <Button
                testID="bot-live-finish"
                size="small"
                variant="secondary"
                label={t("转写到草稿", "Transcribe to draft")}
                onPress={call.finish}
              />
            </If>
            <If when={call.standard() && call.handsFree() && call.phase() === "idle"}>
              <Button
                testID="bot-live-listen"
                size="small"
                variant="secondary"
                disabled={p.draft.blocked()}
                label={t("继续聆听", "Resume listening")}
                onPress={call.listen}
              />
            </If>
            <If when={!!call.transcript()}>
              <Button
                testID="bot-live-append"
                size="small"
                variant="secondary"
                disabled={p.draft.blocked()}
                label={t("添加到草稿", "Add to draft")}
                onPress={call.append}
              />
            </If>
            <If when={call.phase() === "speaking" || call.phase() === "thinking"}>
              <Button
                testID="bot-live-interrupt"
                size="small"
                variant="secondary"
                label={t("打断", "Interrupt")}
                onPress={call.interrupt}
              />
            </If>
          </Actions>
        </If>
      </If>
    </>
  );
}
