import { signal, Text } from "nsh";
import { Button } from "nsh/base";
import { Speech } from "nsh-extra";
import type { TerminalAction } from "../../../../client/inject/terminal-actions";
import { providerLabel, recognitionConfigured } from "../shared/guidance";
import { settingsCopy } from "../shared/settings-copy";
import { speech } from "../shared/speech-state";
import { dictation, recording, stopVoice } from "../shared/voice";

export const speechTerminal: TerminalAction = {
  beforeSend: stopVoice,
  terminal(store, editor, { bold, muted, line }) {
    const audio = speech(store);
    audio.watchInput();
    const zh = () => store.settings().lang === "zh-CN";
    const t = (cn: string, en: string) => (zh() ? cn : en);
    const copy = settingsCopy(zh);
    const mic = recording(store, editor);
    // nsh-extra 0.11.1 disables the OS recognizer on terminal hosts, including
    // Windows. Only offer it on hosts that report it, with no DSH route selected.
    const system = signal(false);
    async function checkSystem() {
      try {
        system.set(await Speech.available());
      } catch {
        system.set(false);
      }
    }
    void checkSystem();
    const useSystem = () =>
      system() && audio.catalog()?.selection.mode === "auto" && !audio.provider();
    const os = dictation(store, editor, useSystem);
    const active = () => mic.active() || os.active();
    const cancel = () => (mic.active() ? mic.cancel() : os.cancel());
    const pending = () => mic.phase() === "starting" || mic.phase() === "transcribing";
    const checking = () => !audio.inputChecked();
    function issue() {
      if (checking()) return t("正在检测语音输入…", "Checking voice input…");
      if (!audio.catalog() || audio.microphone() === undefined)
        return t(
          "语音检测失败，请检查主机连接后重试。",
          "Voice check failed. Check the host connection and retry.",
        );
      if (!audio.microphone())
        return t(
          "请检查默认麦克风和应用的麦克风权限后重试。",
          "Check the default microphone and app permissions, then retry.",
        );
      if (!audio.provider() || recognitionConfigured(audio.catalog()) === false)
        return t(
          "请在桌面端「插件 → 已安装 → 语音输入 → 设置」准备识别服务。",
          "Set up a recognizer in desktop Plugins → Installed → Voice input → Settings.",
        );
      return t("识别服务暂不可用，请稍后重试。", "The recognizer is unavailable. Try again later.");
    }
    function label() {
      if (os.active() || useSystem()) return os.label();
      if (pending()) return t("取消语音输入", "Cancel voice input");
      if (mic.active()) return t("停止并识别", "Stop and transcribe");
      const provider = audio.provider();
      if (mic.eligible() && provider) return providerLabel(provider, copy);
      return issue();
    }
    function toggle() {
      if (pending()) return mic.cancel();
      if (mic.active()) return void mic.finish();
      if (os.active() || useSystem()) return os.toggle();
      if (mic.eligible()) return void mic.start();
      if (checking()) return;
      store.showNotice(t("语音输入", "Voice input"), issue(), "warning");
      void audio.refreshInput();
      void checkSystem();
    }
    const button = () => {
      if (pending()) return "… ×";
      if (mic.active()) {
        const peak = Math.min(1, mic.levels().at(-1) ?? 0);
        return "■ " + String(Math.round(100 * peak)).padStart(3) + "%";
      }
      if (os.active()) return "■";
      if (checking()) return "…";
      if (useSystem()) return t("听写", "Mic");
      if (!mic.eligible()) return t("检查语音", "Check mic");
      return audio.provider()?.location === "cloud" ? t("云端听写", "Cloud mic") : t("听写", "Mic");
    };
    return {
      active,
      cancel,
      render: () => (
        <If when={!!audio.inputOwner()}>
          <Button
            testID="tui-composer-dictate"
            focusable={false}
            accessibilityLabel={label()}
            tooltip={<Text>{label()}</Text>}
            onPress={toggle}
          >
            <Text class={active() ? bold : muted} style={line}>
              {button()}
            </Text>
          </Button>
          <If when={active() && !pending()}>
            <Button
              testID="tui-composer-voice-cancel"
              focusable={false}
              accessibilityLabel={t("取消语音输入", "Cancel voice input")}
              onPress={cancel}
            >
              <Text class={muted} style={line}>
                ×
              </Text>
            </Button>
          </If>
        </If>
      ),
    };
  },
};
