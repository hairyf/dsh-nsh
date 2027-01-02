import { SpeechIcon, ReadIcon } from "./speech-icons";
import { SpeechWaveform } from "../../../../client/components/native/speech-waveform";
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  colors,
  pressFade,
  Tip,
  focusRing,
  menuHighlight,
  menuPressed,
  toggleSizes,
} from "../../../../client/components/gallery-ui";
import { speech } from "../shared/speech-state";
import { recording, readReply, stopVoice } from "../shared/voice";
import type { ActionExtension } from "@dsh-nsh/extensions";

export const voiceInputActions: ActionExtension = {
  watch: (store) => speech(store).watchInput(),
  beforeSend: stopVoice,
  composer(store, editor) {
    const zh = () => store.settings().lang === "zh-CN";
    const mic = recording(store, editor);
    const pending = () => mic.phase() === "starting" || mic.phase() === "transcribing";
    const progress = () =>
      mic.phase() === "starting"
        ? zh()
          ? "请允许使用麦克风…"
          : "Allow microphone access to continue…"
        : speech(store).provider()?.location === "cloud"
          ? zh()
            ? "云端识别中…"
            : "Recognizing in the cloud…"
          : zh()
            ? "识别中…"
            : "Transcribing…";
    const label = () =>
      pending()
        ? progress()
        : mic.active()
          ? zh()
            ? "停止并识别"
            : "Stop and transcribe"
          : zh()
            ? "开始录音"
            : "Start recording";
    return {
      active: mic.active,
      cancel: mic.cancel,
      width: () => (mic.eligible() ? 40 : 0),
      render: () => (
        <If when={mic.eligible() || mic.active()}>
          <View
            style={{
              position: "absolute",
              bottom: 0,
              left: mic.active() ? 0 : undefined,
              right: 40,
              height: 36,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              backgroundColor: colors.surface,
              borderRadius: 18,
            }}
          >
            <If when={mic.active()}>
              <Button
                testID={editor.testID === "app" ? "voice-cancel" : `${editor.testID}-voice-cancel`}
                accessibilityLabel={zh() ? "取消" : "Cancel"}
                onPress={mic.cancel}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.raised,
                }}
              >
                <SpeechIcon name="close-outline" size={14} tint={colors.text} />
              </Button>
              <If when={pending()} else={<SpeechWaveform levels={mic.levels()} />}>
                <Text style={{ flex: 1, fontSize: 12, color: colors.muted }}>{progress()}</Text>
              </If>
            </If>
            <If when={!pending()}>
              <Button
                testID={`${editor.testID}-voice-input`}
                accessibilityLabel={label()}
                tooltip={<Tip label={label()} />}
                onPress={() => void (mic.active() ? mic.finish() : mic.start())}
                activeStyle={pressFade}
                style={{
                  width: mic.active() ? 32 : 28,
                  height: mic.active() ? 32 : 28,
                  borderRadius: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: mic.active() ? colors.raised : undefined,
                }}
              >
                <SpeechIcon
                  name={mic.active() ? "stop-fill" : "microphone-outline"}
                  size={mic.active() ? 14 : 18}
                  tint={colors.text}
                />
              </Button>
            </If>
          </View>
        </If>
      ),
    };
  },
};

export const readAloudActions: ActionExtension = {
  watch: (store) => speech(store).watchReader(),
  beforeSend: stopVoice,
  message(store, item, button) {
    const reader = readReply(store, item);
    return {
      active: reader.active,
      menu: (Action) => (
        <If when={reader.eligible() || reader.active()}>
          <Action
            icon={reader.active() ? "volume-off" : "volume-high"}
            label={reader.label()}
            run={reader.toggle}
          />
        </If>
      ),
      render: () => (
        <If when={reader.eligible() || reader.active()}>
          <Button
            testID="app-read-aloud"
            accessibilityLabel={reader.label()}
            tooltip={<Tip label={reader.label()} />}
            onPress={reader.toggle}
            hoverStyle={menuHighlight()}
            activeStyle={menuPressed()}
            style={button()}
            focusVisibleStyle={focusRing()}
          >
            <ReadIcon
              active={reader.active()}
              loading={reader.loading()}
              size={toggleSizes.small.icon}
            />
          </Button>
        </If>
      ),
    };
  },
};
