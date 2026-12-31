import { cleanup, effect, signal, View } from "nsh";
import { Button, Card } from "../../../../../client/components/gallery-ui";
import {
  Actions,
  Note,
  Page,
  SettingsRow,
  translator,
} from "../../../../../client/app/pages/layout";
import { Choice } from "../../../../../client/app/features/providers/controls";
import type {
  PluginSettingsPageProps,
  PluginSettingsSection,
} from "../../../../../client/inject/app-types";
import { botApi } from "../../shared/api";
import {
  inputBundle,
  selectedVoice,
  voiceProvider,
  type Engine,
  type Mode,
  type TtsEngine,
  type VoiceStatus,
} from "../../shared/live/types";
import { liveInput, providerDestination } from "../../shared/live/services";
import type { Translate } from "../contracts";
import { voiceStatus } from "./status";

export function voiceSetup(t: Translate, status: VoiceStatus) {
  const { liveEngine, ttsEngine } = status.prefs;
  const engine = liveEngine === "cascade" ? ttsEngine : liveEngine;
  const [id, name] =
    engine === "gemini"
      ? ["google", "Google"]
      : engine === "deepseek"
        ? ["deepseek-custom", "DeepSeek"]
        : ["openai", "OpenAI"];
  const provider = voiceProvider(status);
  const detail = () => {
    if (provider?.configured) {
      return [t("已检测到凭据", "Credentials detected"), provider.model]
        .filter(Boolean)
        .join(" · ");
    }
    if (/gateway|official api key/i.test(provider?.reason ?? "")) {
      return t(
        "请使用官方 API 地址和独立的官方密钥。",
        "Use the official endpoint and a dedicated official API key.",
      );
    }
    if (engine === "deepseek")
      return t("请先配置 DeepSeek 朗读服务。", "Set up DeepSeek speech first.");
    return t(
      "请保存官方 API Key，启用 " + name + " 并保留至少一个对话模型。",
      "Save an official API key and enable " + name + " with at least one chat model.",
    );
  };
  return { id, label: t(name + " 配置", name + " settings"), detail: detail() };
}

export function engines(t: Translate) {
  return [
    { value: "cascade", label: t("标准", "Standard") },
    { value: "openai", label: "OpenAI Realtime" },
    { value: "gemini", label: "Gemini Live" },
  ] as const;
}
export function modes(t: Translate) {
  return [
    { value: "vad", label: t("免提", "Hands-free") },
    { value: "ptt", label: t("按住说话", "Push to talk") },
  ] as const;
}
export function liveSettings(t: Translate): PluginSettingsSection[] {
  return [
    {
      id: "live",
      icon: "volume-high",
      title: t("实时语音", "Live voice"),
      detail: t("通话引擎、输入模式与音色", "Engine, input mode and voice"),
      keywords: "通话 语音 实时 朗读 OpenAI Gemini voice live",
      render: (p) => <LiveSettings {...p} />,
    },
  ];
}
function LiveSettings(p: PluginSettingsPageProps) {
  const t = translator(p.store);
  const api = botApi(p.store);
  const { status, request, error, pending, owner } = voiceStatus(p.store, api, t);
  const readOnly = signal(true);
  let disposed = false;
  let generation = 0;
  cleanup(() => {
    disposed = true;
  });
  const accessError = signal("");
  async function access() {
    if (disposed) return;
    const ticket = ++generation;
    const device = owner();
    const current = () => !disposed && ticket === generation && device === owner();
    readOnly.set(true);
    accessError.set("");
    try {
      const team = await api.state();
      if (current()) {
        readOnly.set(!!team.readOnly);
        if (team.readOnly) accessError.set(t("当前团队为只读", "This team is read-only"));
      }
    } catch (e) {
      if (current()) accessError.set(e instanceof Error ? e.message : String(e));
    }
  }
  effect(() => {
    const target = owner();
    queueMicrotask(() => {
      if (!disposed && owner() === target) void access();
    });
  });
  const prefs = () => status()!.prefs;
  const provider = () => voiceProvider(status()!);
  const setup = () => voiceSetup(t, status()!);
  const saving = () => pending() || readOnly();
  const standard = () => prefs().liveEngine === "cascade";
  const recognizer = () => liveInput(p.store)?.provider();
  const voiceKey = () =>
    standard()
      ? "ttsVoice"
      : prefs().liveEngine === "gemini"
        ? "geminiRealtimeVoice"
        : "openaiRealtimeVoice";
  return (
    <Page id="ds-bot-live" compact={p.compact} title={t("实时语音", "Live voice")}>
      <If when={!!error() || !!accessError()}>
        <Actions>
          <Note error text={error() || accessError()} />
          <Button
            variant="secondary"
            size="small"
            label={t("重试", "Retry")}
            testID="bot-live-settings-retry"
            disabled={pending()}
            onPress={() => {
              void access();
              void request();
            }}
          />
        </Actions>
      </If>
      <If when={!status() && pending()}>
        <Note text={t("正在读取语音设置…", "Loading voice settings…")} />
      </If>
      <If when={!!status()}>
        <Card flush>
          <SettingsRow
            first
            label={t("默认引擎", "Default engine")}
            detail={
              standard()
                ? t(
                    "使用已选语音输入，转写追加到本对话草稿。",
                    "Transcribe with the selected input into this conversation’s draft.",
                  )
                : t("通话音频由选中的提供商处理。", "The selected provider processes call audio.")
            }
          >
            <Choice
              settings
              label={t("实时语音引擎", "Live voice engine")}
              items={engines(t).map(({ label, value }) => ({ title: label, value }))}
              value={prefs().liveEngine}
              disabled={saving()}
              change={(value) => void request({ liveEngine: value as Engine })}
            />
          </SettingsRow>
          <SettingsRow label={t("输入模式", "Input mode")}>
            <Choice
              settings
              label={t("输入模式", "Input mode")}
              items={modes(t).map(({ label, value }) => ({ title: label, value }))}
              value={prefs().liveInputMode}
              disabled={saving()}
              change={(value) => void request({ liveInputMode: value as Mode })}
            />
          </SettingsRow>
          <If when={standard()}>
            <SettingsRow label={t("语音输入", "Voice input")} detail={recognizer()?.name}>
              <Actions>
                <Button
                  testID="bot-live-input-settings"
                  size="small"
                  variant="secondary"
                  label={t("配置语音输入", "Set up voice input")}
                  onPress={() => p.openSettings?.(`configuration:${inputBundle}`)}
                  disabled={!p.openSettings}
                />
              </Actions>
            </SettingsRow>
            <SettingsRow
              label={t("通话中朗读回复", "Read replies during calls")}
              detail={t(
                "启用云端朗读会将回复发送给选中的服务。",
                "Cloud speech sends replies to the selected service.",
              )}
            >
              <Choice
                settings
                label={t("朗读服务", "Read aloud")}
                value={prefs().ttsEngine}
                items={[
                  { value: "system", title: t("关闭云端朗读", "Cloud speech off") },
                  { value: "deepseek", title: "DeepSeek" },
                  { value: "openai", title: "OpenAI" },
                ]}
                disabled={saving()}
                change={(value) => void request({ ttsEngine: value as TtsEngine })}
              />
            </SettingsRow>
          </If>
          <If when={!!provider()?.voices?.length}>
            <SettingsRow label={t("音色", "Voice")}>
              <Choice
                settings
                label={t("音色", "Voice")}
                items={(provider()?.voices ?? []).map((v) => ({ value: v, title: v }))}
                value={selectedVoice(prefs())}
                change={(v) => void request({ [voiceKey()]: v })}
                disabled={saving()}
              />
            </SettingsRow>
          </If>
          <If when={!!provider()}>
            <SettingsRow label={t("提供商", "Providers")} detail={setup().detail}>
              <View style={{ alignItems: "flex-start" }}>
                <Button
                  testID="bot-live-providers"
                  size="small"
                  variant="secondary"
                  label={setup().label}
                  disabled={!p.openSettings}
                  onPress={() => p.openSettings?.(providerDestination(p.store, setup().id))}
                />
              </View>
            </SettingsRow>
          </If>
        </Card>
        <If when={!standard() && !status()?.realtime.wsRelay}>
          <Note
            error
            text={t(
              "所连设备未提供实时语音中继。",
              "The connected device has no live voice relay.",
            )}
          />
        </If>
      </If>
    </Page>
  );
}
