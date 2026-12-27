import { SpeechIcon, ReadIcon } from "./speech-icons";
import { Text, View } from "nsh";
import { Button } from "nsh/base";
import {
  colors,
  pressFade,
  Tip,
  focusRing,
  menuHighlight,
  menuPressed,
} from "../../../client/components/gallery-ui";
import { speech } from "./speech-state";
import { dictation, recording, readReply, stopVoice } from "./voice";
import type { ActionExtension } from "../actions";

export const speechActions: ActionExtension = {
  watch: (store) => speech(store).watch(),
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
    // Waveform.tsx: map the original 640 x 40 SVG viewBox into the measured NSH row.
    const bars = Array.from({ length: 80 }, (_, index) => index);
    const barHeight = (bar: { level: number }) => {
      const height = 1 + Math.min(1, bar.level * 5) * 17;
      return ((height * 2) / 40) * 24;
    };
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
              <If
                when={pending()}
                else={
                  <View
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      height: 24,
                      minWidth: 24,
                      justifyContent: "space-around",
                    }}
                  >
                    <Each of={bars} key={(i) => i}>
                      {(i) => (
                        <View
                          style={{
                            width: "0.46875%",
                            opacity: 0.25 + i() / 120,
                            height: barHeight({ level: mic.levels()[i()] }),
                            borderRadius: 2,
                            backgroundColor: colors.muted,
                          }}
                        />
                      )}
                    </Each>
                  </View>
                }
              >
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
            <ReadIcon active={reader.active()} loading={reader.loading()} />
          </Button>
        </If>
      ),
    };
  },
  terminal(store, blocked, insert, { bold, muted, line }) {
    const mic = dictation(store, blocked, insert);
    return (
      <If when={!!mic.enabled()}>
        <Button
          testID="tui-composer-dictate"
          focusable={false}
          accessibilityLabel={mic.label()}
          tooltip={<Text>{mic.label()}</Text>}
          onPress={mic.toggle}
        >
          <Text class={mic.active() ? bold : muted} style={line}>
            {mic.active() ? "■" : store.settings().lang === "zh-CN" ? "听写" : "Mic"}
          </Text>
        </Button>
      </If>
    );
  },
};
