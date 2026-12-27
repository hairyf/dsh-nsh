import { NoticeToast, showAppNotice } from "../../../client/app/ui/notice-toast";
import { windowSize, colorScheme, platform, mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../../client/shared/app-store";
import { speech, inputBundle, readBundle } from "./speech-state";
import { readAloudAdapter, voiceInputAdapter } from "./index";

mount(() => {
  let rejectVoice = true,
    rejectProvider = true;
  const notices = signal(0);
  const checks = signal(0);
  let failedStatus = false;
  const read = signal(true);
  let signedIn = true;
  let voice = "stella",
    providerId = "deepseek-asr",
    language = "auto";
  const store = {
    showNotice(title: string, description: string) {
      notices.update((n) => n + 1);
      showAppNotice(title, description, "warning");
    },
    management: {
      bundles: () =>
        [inputBundle, readBundle].map((name) => ({
          name,
          installed: name === inputBundle && platform.os === "android",
          enabled: name === inputBundle && platform.os === "android",
          official: true,
          availability: name === inputBundle ? "profile" : "installation",
          rows: [],
        })),
      plugins: () => [],
    },
    starting: () => false,
    engineReady: () => true,
    runtime: () => ({ profile: "test", dshPid: 1 }),
    settings: () => ({ lang: "en" }),
    async requestAsync(action: string, p: Record<string, string>) {
      if (action === "voice/requestInput") {
        checks.update((n) => n + 1);
        return false;
      }
      if (action === "voice/status" && !failedStatus) {
        failedStatus = true;
        throw new Error("offline");
      }
      if (action === "voice/status")
        return !signedIn
          ? { state: "sign-in-required" }
          : { state: "ready", synthesis: { voice, voices: ["stella", "tide"], sampleRate: 24000 } };
      if (action === "voice/catalog")
        return {
          providers: [
            {
              id: "deepseek-asr",
              name: "DeepSeek",
              location: "cloud",
              languages: ["auto"],
              preparation: { phase: "unavailable", reason: "sign-in-required" },
            },
            {
              id: "external-route",
              name: "Studio",
              location: "cloud",
              languages: ["auto"],
              preparation: { phase: "unavailable", reason: "sign-in-required" },
            },
            {
              id: "sensevoice-local",
              name: "SenseVoiceSmall (INT8)",
              location: "host-local",
              languages: ["auto", "zh"],
              preparation: { phase: "ready" },
            },
          ],
          maxAudioBytes: 32000,
          maxDurationSeconds: 1,
          selection: { mode: "explicit", providerId, language },
        };
      if (action === "voice/configure") {
        if (rejectVoice) {
          rejectVoice = false;
          throw new Error("not saved");
        }
        voice = p.voice;
        return null;
      }
      if (action === "voice/select") {
        if (rejectProvider) {
          rejectProvider = false;
          throw new Error("not saved");
        }
        if (Object.keys(p).length !== 1) throw new Error("invalid patch");
        signedIn = false;
        providerId = p.providerId ?? providerId;
        language = p.language ?? language;
        if (p.language) throw new Error("response lost after commit");
        return null;
      }
      return false;
    },
  } as unknown as DshStore;
  const props = { store, compact: windowSize().width <= 720, back: () => read.set(!read()) };
  const tts = readAloudAdapter.configuration!,
    asr = voiceInputAdapter.configuration!;
  return (
    <View style={{ flex: 1 }}>
      <NoticeToast />
      <Text>{"Notices " + notices() + " " + colorScheme()}</Text>
      <Text>{`Checks ${checks()}`}</Text>
      <Text>{`Read configured ${String(tts.configured?.(store))}`}</Text>
      <Text>{`Chosen ${speech(store).status()?.synthesis?.voice ?? ""}`}</Text>
      <Text>{`Configured ${String(asr.configured?.(store))}`}</Text>
      <Text>{`Ready ${String(speech(store).ready())} ${speech(store).catalog()?.selection.language}`}</Text>
      <If when={read()} else={asr.render(props)}>
        {tts.render(props)}
      </If>
    </View>
  );
});
