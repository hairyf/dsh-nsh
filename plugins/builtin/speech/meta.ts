import type { PluginMeta } from "../../../client/inject/types";
export const readBundle = "@deepseek-ai/dsh-read-aloud-bundle";
export const inputBundle = "@deepseek-ai/dsh-experimental-voice-input-bundle";
export const readAloudMeta: PluginMeta = {
  id: "read-aloud",
  packageName: readBundle,
  requiredRows: ["text-to-speech", "read-aloud", "ui-read-aloud"],
  cardIconSize: 23,
  title: { zh: "朗读", en: "Read aloud" },
  description: {
    zh: "用 DeepSeek 朗读助手回复",
    en: "Listen to assistant replies with DeepSeek",
  },
  icon: "volume-high",
};
export const voiceInputMeta: PluginMeta = {
  id: "voice-input",
  packageName: inputBundle,
  requiredRows: ["speech-to-text", "api-speech-to-text", "ui-voice-input"],
  cardIconSize: 25,
  title: { zh: "语音输入", en: "Voice input" },
  description: { zh: "将录音转写到草稿", en: "Transcribe recordings into drafts" },
  icon: "volume-low",
};

export const metadata = {
  id: "speech",
  official: true,
  order: 4,
  packages: [voiceInputMeta, readAloudMeta],
} as const;
