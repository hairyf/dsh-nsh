import { computed, linkedSignal } from "nsh";
import {
  preparationCard,
  voicePreparation,
  providerLabel,
  providerPatch,
  voiceOptions,
} from "../shared/guidance";
import { ReadIcon, SpeechIcon, StepDot } from "./speech-icons";
import { Select } from "nsh/base";
import {
  listboxProps,
  OptionRow,
  Picker,
} from "../../../../client/components/gallery-ui/look/listbox";
import { createAccount } from "../../../../client/app/features/sessions/account-state";
import { AccountDialog } from "../../../../client/app/features/sessions/account-footer";
import { Progress, Button } from "nsh/base";
import { viewport as windowSize } from "../../../../client/components/native/zoom";
import { effect, lifecycle, platform, openUrl, cleanup, signal, Text, View } from "nsh";
import {
  Button as GalleryButton,
  alpha,
  colors,
  menuHighlight,
  menuPressed,
  Tip,
  progressLook,
  pressFade,
} from "../../../../client/components/gallery-ui";
import { speech } from "../shared/speech-state";
import { ConfigurationPage } from "../../../../client/app/pages/configuration-page";
import { settingsCopy } from "../shared/settings-copy";
import type { SpeechCatalog } from "../shared/contracts";
import { audition } from "../shared/voice";
import type { AppPluginAdapter } from "@dsh-nsh/extensions";

type Props = Parameters<NonNullable<AppPluginAdapter["configuration"]>["render"]>[0];
function SignIn(p: Pick<Props, "store"> & { label: string }) {
  const store = p.store,
    t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  const account = createAccount({ store, t });
  effect(() => {
    if (account.signedIn()) {
      const timer = setTimeout(() => void speech(store).refresh(), 0);
      return () => clearTimeout(timer);
    }
  });
  return (
    <View>
      <GalleryButton
        variant="secondary"
        label={p.label}
        disabled={!account.host() || account.problem() === "unsupported" || account.signedIn()}
        onPress={() => account.start()}
      />
      <AccountDialog store={store} t={t} account={account} />
    </View>
  );
}
function MicrophoneCheck(p: Pick<Props, "store">) {
  const { store } = p,
    audio = speech(store),
    t = (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
  let generation = 0,
    pending = "";
  const owner = () =>
    platform.os === "android" && lifecycle() === "active" ? audio.dictationOwner() : "";
  const checking = linkedSignal(() => {
    owner();
    return false;
  });
  effect(() => {
    owner();

    return () => {
      generation++;
      if (pending) {
        void store.requestAsync("voice/cancel", { requestId: pending }).catch(() => {});
        pending = "";
      }
    };
  });
  async function request() {
    const target = owner();
    if (!target || checking() || audio.input()) return;
    const token = ++generation;
    checking.set(true);

    const current = () => generation === token && target === owner();
    const requestId = (pending = crypto.randomUUID());
    const ok = await store
      .requestAsync<boolean>("voice/requestInput", { requestId })
      .catch(() => false);
    if (!current()) return;
    pending = "";
    if (ok === true) await audio.refresh();
    if (!current()) return;
    checking.set(false);
    if (ok !== true || !audio.input())
      store.showNotice(
        t("语音输入", "Voice input"),
        t(
          "未检测到可用输入，请检查麦克风权限后重试。",
          "No input detected. Check microphone access and try again.",
        ),
        "warning",
      );
  }
  return (
    <View style={{ gap: 6 }}>
      <GalleryButton
        label={t("授权并检测麦克风", "Allow and check microphone")}
        disabled={!owner() || checking()}
        onPress={() => void request()}
      />
      <Text style={{ color: colors.muted }}>
        {t(
          "授权后请立即发声。检测最长一秒，不保存录音。",
          "Speak immediately after granting access. The check lasts up to one second. No audio is saved.",
        )}
      </Text>
      <If when={checking()}>
        <Text style={{ color: colors.muted }}>{t("正在检测麦克风…", "Checking microphone…")}</Text>
      </If>
    </View>
  );
}
type Provider = SpeechCatalog["providers"][number];
type Copy = ReturnType<typeof settingsCopy>;
type PickerProps = {
  feedback?: { busy: boolean; failed: boolean; zh: boolean; retry: () => void };
  label: string;
  items: { value: string; title: string }[];
  value: string;
  disabled: boolean;
  change: (value: string) => void;
};
function VoicePicker(p: PickerProps) {
  const opened = signal(false);
  const status = () => {
    const f = p.feedback;
    if (!f) return "";
    if (f.busy) return f.zh ? "加载中…" : "Loading…";
    if (f.failed) return f.zh ? "加载失败" : "Could not load options";
    if (!p.items.length) return f.zh ? "暂无选项" : "No options available";
    return "";
  };
  const items = () => {
    const message = status();
    if (!message) return p.items.map((i) => ({ ...i, disabled: p.disabled }));
    return [
      { value: "__speech_status", title: message, disabled: true },
      ...(!p.feedback?.busy
        ? [{ value: "__speech_retry", title: p.feedback?.zh ? "重试" : "Retry", disabled: false }]
        : []),
    ];
  };
  return (
    <Select
      {...listboxProps()}
      accessibilityLabel={p.label}
      items={items()}
      value={p.value}
      onOpenChange={(e) => opened.set(e.open)}
      onChange={({ value }) => {
        if (value === "__speech_retry" && status()) {
          p.feedback?.retry();
          return;
        }
        if (value && !status() && !p.disabled) p.change(value);
      }}
      renderItem={(item) => <OptionRow item={item} />}
      trigger={
        <Picker
          title={p.items.find((i) => i.value === p.value)?.title || p.label}
          open={opened()}
        />
      }
    />
  );
}
function Field(p: PickerProps) {
  const stacked = () => windowSize().width <= 480;
  return (
    <View
      style={{
        flexDirection: stacked() ? "column" : "row",
        alignItems: stacked() ? "stretch" : "center",
        gap: stacked() ? 6 : 12,
      }}
    >
      <Text style={{ fontSize: 13, width: stacked() ? undefined : 100, color: colors.text }}>
        {p.label}
      </Text>
      <View
        style={{
          flex: stacked() ? undefined : 1,
          maxWidth: stacked() ? undefined : 280,
          minWidth: 120,
        }}
      >
        <VoicePicker
          label={p.label}
          feedback={p.feedback}
          items={p.items}
          value={p.value}
          disabled={p.disabled}
          change={p.change}
        />
      </View>
    </View>
  );
}
function Hint(p: { text: string }) {
  return <Text style={{ fontSize: 12, color: colors.muted }}>{p.text}</Text>;
}
function Billing(p: { read: boolean; c: Copy; store: Props["store"] }) {
  const c = p.c;
  const guide = () => c(p.read ? "settings.guide" : "cloudGuide");
  async function open() {
    try {
      await openUrl(c(p.read ? "settings.guideUrl" : "cloudGuideUrl"));
    } catch {
      p.store.showNotice(
        guide(),
        p.store.settings().lang === "zh-CN"
          ? "无法打开指南，请重试。"
          : "Could not open guide. Try again.",
        "warning",
      );
    }
  }
  return (
    <View style={{ gap: 4 }}>
      <Hint text={c(p.read ? "settings.billing" : "cloudBilling")} />
      <If when={p.read}>
        <Hint text={c("settings.languages")} />
      </If>
      <Button
        accessibilityLabel={guide()}
        activeStyle={pressFade}
        onPress={() => void open()}
        style={{ alignSelf: "flex-start" }}
      >
        <Text style={{ fontSize: 12, color: colors.accent }}>{guide()}</Text>
      </Button>
    </View>
  );
}
function Estimate(p: { estimate: NonNullable<Provider["setupEstimate"]>; c: Copy }) {
  const c = p.c;
  return (
    <View
      style={{ padding: 12, borderRadius: 8, gap: 10, backgroundColor: alpha(colors.text, 0.05) }}
    >
      <Text style={{ fontSize: 13, color: colors.muted }}>{c("setup.local")}</Text>
      <View style={{ gap: 6 }}>
        <Each of={["disk", "memory", "time"]}>
          {(key) => (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Text style={{ fontSize: 13, width: 72, color: colors.muted }}>
                {c("setup." + key())}
              </Text>
              <Text style={{ fontSize: 13, flex: 1, color: colors.text }}>
                {c("setup." + key() + "Value", {
                  gb:
                    (key() === "disk"
                      ? p.estimate.recommendedDiskBytes
                      : p.estimate.expectedMemoryBytes) / 1e9,
                  min: p.estimate.minimumMinutes,
                  max: p.estimate.maximumMinutes,
                })}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Hint text={c("setup.estimateNote")} />
    </View>
  );
}
type Save = (action: string, params: Record<string, unknown>) => Promise<void>;
function PreparationCard(p: {
  store: Props["store"];
  v: Provider;
  disabled: boolean;
  save: Save;
  c: Copy;
}) {
  const c = p.c,
    expanded = signal(false),
    source = signal(""),
    now = signal(Date.now());
  const state = () => p.v.preparation,
    phase = () => state().phase,
    steps = () => state().steps ?? [];
  const card = computed(() => preparationCard(p.v, p.store.engineReady(), source(), now(), c));
  const sources = () => card().sources,
    origin = () => card().selectedSource,
    canPrepare = () => card().canPrepare,
    preparing = () => card().preparing,
    started = () => card().startedAt;
  effect(() => {
    if (preparing() && started() != null) {
      const timer = setInterval(() => now.set(Date.now()), 1000);
      return () => clearInterval(timer);
    }
  });
  const summary = () => (expanded() && steps().length ? c("preparationSteps") : card().summary);
  const metric = () => card().metric;
  const percent = () =>
    Math.floor(((state().completedBytes ?? 0) / (state().totalBytes || 1)) * 100);
  const progress = () => (
    <View style={{ gap: 4 }}>
      <If when={!!metric()}>
        <Hint text={metric()} />
      </If>
      <If when={phase() === "downloading" && !!state().totalBytes}>
        <Progress value={percent()} {...progressLook(percent, { height: 6 })} />
      </If>
    </View>
  );
  return (
    <View
      testID={"speech-provider-" + p.v.id}
      style={{
        borderWidth: 0.5,
        borderColor: colors.border,
        borderRadius: 10,
        padding: 14,
        gap: 10,
      }}
    >
      <Text style={{ fontWeight: "600", fontSize: 13, color: colors.text }}>
        {providerLabel(p.v, c)}
      </Text>
      <If when={phase() === "unprepared" && p.v.location === "host-local" && !!p.v.setupEstimate}>
        <Estimate estimate={p.v.setupEstimate!} c={c} />
      </If>
      <Button
        accessibilityLabel={summary()}
        disabled={!steps().length}
        onPress={() => expanded.set(!expanded())}
        activeStyle={pressFade}
        style={{
          minHeight: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          flexWrap: "wrap",
        }}
      >
        <StepDot state={phase()} />
        <Text style={{ flex: 1, minWidth: 0, fontSize: 13, color: colors.text }}>{summary()}</Text>
        <If when={!expanded() && !!metric()}>
          <Hint text={metric()} />
        </If>
        <If when={!!steps().length}>
          <SpeechIcon
            name={expanded() ? "chevron-up-outline" : "chevron-down-outline"}
            tint={colors.muted}
            size={14}
          />
        </If>
      </Button>
      <If when={!expanded() && phase() === "downloading" && !!state().totalBytes}>
        <Progress value={percent()} {...progressLook(percent, { height: 6 })} />
      </If>
      <If when={expanded() && !!steps().length}>
        <View style={{ gap: 14, paddingTop: 16, paddingBottom: 2 }}>
          <Each of={steps()} key={(s) => s.kind}>
            {(step) => (
              <View
                accessibilityLabel={
                  c("step." + step().kind, { name: p.v.name }) +
                  " · " +
                  c("stepStatus." + step().status)
                }
                style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}
              >
                <View style={{ marginTop: 1 }}>
                  <StepDot state={step().status} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <Text
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      color: step().status === "pending" ? colors.muted : colors.text,
                    }}
                  >
                    {c("step." + step().kind, { name: p.v.name })}
                  </Text>
                  <If when={step().status === "running"}>
                    {progress()}
                    <If when={phase() === "downloading"}>
                      <Text style={{ fontSize: 11, color: colors.muted }}>
                        {state().resource ?? ""}
                      </Text>
                    </If>
                  </If>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={canPrepare() && !!sources().length}>
        <View style={{ gap: 6 }}>
          <Field
            label={c("sourceChoice")}
            items={[
              ...(sources().length > 1 ? [{ value: "auto", title: c("sourceAuto") }] : []),
              ...sources().map((value) => ({
                value,
                title:
                  value === "https://huggingface.co"
                    ? c("sourceHuggingFace")
                    : value === "https://hf-mirror.com"
                      ? c("sourceMirror")
                      : value,
              })),
            ]}
            value={origin() || "auto"}
            disabled={p.disabled || sources().length === 1}
            change={(v) => source.set(v === "auto" ? "" : v)}
          />
          <Hint text={c(origin() ? "sourceManualHelp" : "sourceAutoHelp")} />
        </View>
      </If>
      <If when={canPrepare() || (preparing() && phase() !== "waking") || card().requiresLogin}>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <If when={card().requiresLogin}>
            <SignIn store={p.store} label={c("signIn")} />
          </If>
          <If when={canPrepare()}>
            <GalleryButton
              size="small"
              variant="secondary"
              disabled={p.disabled}
              label={c(phase() === "unprepared" ? "prepare" : "retryPrepare")}
              onPress={() =>
                void p.save("voice/prepare", {
                  providerId: p.v.id,
                  ...(origin() ? { options: { downloadSource: origin() } } : {}),
                })
              }
            />
          </If>
          <If when={preparing() && phase() !== "waking"}>
            <GalleryButton
              size="small"
              variant="ghost"
              label={c("cancelPrepare")}
              disabled={p.disabled || phase() === "cancelling"}
              onPress={() => void p.save("voice/cancelPreparation", { providerId: p.v.id })}
            />
          </If>
        </View>
      </If>
    </View>
  );
}
export function Settings(p: Props & { read: boolean }) {
  const { store } = p,
    audio = speech(store),
    sample = audition(store),
    zh = () => store.settings().lang === "zh-CN",
    t = (a: string, b: string) => (zh() ? a : b),
    c = settingsCopy(zh);
  const owner = p.read ? audio.readOwner : audio.inputOwner,
    selection = () => audio.catalog()?.selection,
    facts = () => audio.status()?.synthesis;
  const title = () => (p.read ? t("朗读", "Read aloud") : t("语音输入", "Voice input"));
  const loading = signal(true),
    saving = signal(false),
    disabled = () => !owner() || saving() || loading();
  const providers = () => audio.catalog()?.providers ?? [],
    automatic = () => selection()?.mode === "auto";
  const preferences = computed(() => voicePreparation(audio.catalog() ?? null, { t: c }));
  const cards = () => preferences().cards,
    offered = () => preferences().options;
  const preparing = new Set<string>();
  let live = true;
  cleanup(() => {
    live = false;
  });
  const unavailable = () => (p.read ? !audio.status() : !selection());
  async function refresh() {
    loading.set(true);
    await audio.refresh();
    if (live) loading.set(false);
  }
  const feedback = () => ({
    busy: loading(),
    failed: unavailable(),
    zh: zh(),
    retry: () => void refresh(),
  });
  void refresh();
  const save: Save = async (action, params) => {
    const target = owner();
    if (disabled()) return;
    if (p.read) sample.stop();
    saving.set(true);
    try {
      let reason = "";
      try {
        await store.requestAsync(action, params);
      } catch (error) {
        reason = error instanceof Error ? error.message || "failed" : String(error) || "failed";
      }
      if (!live || target !== owner()) return;
      if (!reason && action === "voice/prepare") preparing.add(String(params.providerId));
      // A configure RPC is void. A lost response does not imply the write was rejected.
      const [read, input] = await audio.refresh();
      if (!live || target !== owner()) return;
      const saved = input?.[0]?.selection;
      if (action === "voice/configure") {
        if (read?.[0]?.synthesis?.voice === params.voice) return;
      } else if (action === "voice/select") {
        const providerSaved =
          params.providerId === undefined ||
          (params.providerId === "auto"
            ? saved?.mode === "auto"
            : saved?.mode === "explicit" && saved.providerId === params.providerId);
        if (providerSaved && (params.language === undefined || saved?.language === params.language))
          return;
      } else if (!reason) return;
      let message =
        action === "voice/configure"
          ? c("settings.voiceFailed")
          : action !== "voice/select"
            ? t("模型准备操作失败，请重试。", "Model preparation failed. Try again.")
            : params.providerId === undefined
              ? t("识别语言未保存，请重试。", "Could not save recognition language. Try again.")
              : t("识别服务未保存，请重试。", "Could not save recognition service. Try again.");
      if (!reason && !(p.read ? read?.[0]?.synthesis : saved))
        message = t("无法确认保存结果，请重新检测。", "Could not verify the change. Check again.");
      else if (
        reason.includes("Speech selection requires the settings service and a profile entry")
      )
        message = t(
          "当前配置缺少语音设置服务或配置条目。",
          "Speech settings service or profile entry is missing.",
        );
      else if (reason.includes("Speech provider is unavailable"))
        message = t(
          "所选识别服务不可用，请重新检测。",
          "Recognition service unavailable. Check again.",
        );
      else if (reason.includes("No registered speech provider supports language"))
        message = t(
          "当前识别服务均不支持该语言。",
          "No recognition service supports this language.",
        );
      store.showNotice(title(), message, "warning");
    } finally {
      saving.set(false);
    }
  };
  effect(() => {
    owner();
    return () => preparing.clear();
  });
  effect(() => {
    if (p.read) return;
    const rows = providers();
    for (const v of rows) {
      const state = v.preparation;
      if (!preparing.has(v.id)) continue;
      if (state.phase === "failed") {
        preparing.delete(v.id);
        const d = state.download;
        const detail = d
          ? [
              c("download." + d.reason, { resource: d.resource, status: d.status ?? "" }),
              c("downloadAdvice." + d.reason),
              c("downloadSource", { source: d.source }),
              d.code ? c("downloadCode", { code: d.code }) : "",
            ]
              .filter(Boolean)
              .join(" ")
          : (state.message ?? c("short.failed"));
        store.showNotice(providerLabel(v, c), detail, "warning");
      } else if (["ready", "standby", "cancelled", "unavailable"].includes(state.phase))
        preparing.delete(v.id);
    }
    if (
      rows.some((v) =>
        ["checking", "downloading", "loading", "waking", "cancelling"].includes(
          v.preparation.phase,
        ),
      )
    ) {
      const timer = setTimeout(() => void audio.refresh(), 2000);
      return () => clearTimeout(timer);
    }
  });
  const sampleLabel = () => c(sample.current() ? "settings.sampleStop" : "settings.sample");
  return (
    <ConfigurationPage
      inlineTitle={p.inline ? t("设置", "Settings") : undefined}
      id={p.read ? "read-aloud" : "voice-input"}
      compact={p.compact}
      title={title()}
      description={
        p.read
          ? t("用 DeepSeek 朗读助手回复", "Listen to assistant replies with DeepSeek")
          : t("将录音转写到草稿", "Transcribe recordings into drafts")
      }
      refreshLabel={t("重新检测", "Detect again")}
      refresh={() => void refresh()}
      busy={loading() || saving()}
      back={p.back}
      backLabel={t("返回插件", "Back to plugins")}
    >
      <View style={{ gap: 12 }}>
        <If when={p.read}>
          <If when={audio.status()?.state === "sign-in-required"}>
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
              <Text style={{ fontSize: 13, color: colors.muted, maxWidth: "100%" }}>
                {c("settings.signInRequired")}
              </Text>
              <SignIn store={store} label={c("settings.signIn")} />
            </View>
          </If>
          <If when={audio.status()?.state === "unavailable"}>
            <Hint text={c("settings.unavailable")} />
          </If>
          <If when={p.read}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <Text style={{ fontSize: 13, color: colors.text, width: 100 }}>
                {c("settings.voice")}
              </Text>
              <View style={{ flex: 1, minWidth: 120, maxWidth: 280 }}>
                <VoicePicker
                  label={c("settings.voice")}
                  feedback={feedback()}
                  items={voiceOptions(facts()?.voices ?? [], c)}
                  value={facts()?.voice ?? ""}
                  disabled={disabled()}
                  change={(voice) => void save("voice/configure", { voice })}
                />
              </View>
              <Button
                accessibilityLabel={sampleLabel()}
                tooltip={<Tip label={sampleLabel()} />}
                disabled={disabled() || !audio.canPlay()}
                onPress={() =>
                  sample.current() ? sample.stop() : sample.toggle(facts()?.voice ?? "")
                }
                hoverStyle={menuHighlight()}
                activeStyle={menuPressed()}
                style={{
                  height: 28,
                  width: 28,
                  borderRadius: 6,
                  opacity: disabled() || !audio.canPlay() ? 0.4 : 1,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <ReadIcon active={!!sample.current()} loading={sample.loading()} />
              </Button>
            </View>
          </If>
          <If when={audio.status()?.state === "ready" && !audio.output()}>
            <Hint
              text={t("此设备没有可用的音频输出。", "No audio output is available on this device.")}
            />
          </If>
          <Billing c={c} store={store} read={true} />
        </If>
        <If when={!p.read}>
          <View style={{ gap: 12, marginVertical: 6 }}>
            <Field
              label={c("inputDevice")}
              feedback={{ ...feedback(), failed: !audio.input() }}
              value="default"
              items={[
                {
                  value: "default",
                  title: c("systemMicrophone"),
                },
              ]}
              disabled={true}
              change={() => {}}
            />
            <If when={!audio.input() && platform.os === "android" && !!audio.dictationOwner()}>
              <MicrophoneCheck store={store} />
            </If>
            <Field
              label={c("provider")}
              feedback={feedback()}
              items={
                !providers().length
                  ? []
                  : [
                      { value: "auto", title: c("providerAuto") },
                      ...providers().map((v) => ({ value: v.id, title: providerLabel(v, c) })),
                    ]
              }
              value={automatic() ? "auto" : (selection()?.providerId ?? "")}
              disabled={disabled()}
              change={(providerId) =>
                void save("voice/select", providerPatch(audio.catalog(), providerId))
              }
            />
            <If when={!!preferences().selected}>
              <Hint
                text={c("selection.current", {
                  name: preferences().selected ? providerLabel(preferences().selected!, c) : "",
                })}
              />
            </If>
            <If when={preferences().cloudBilled}>
              <Billing store={store} c={c} read={false} />
            </If>
            <Field
              label={c("language")}
              feedback={feedback()}
              items={offered()}
              value={selection()?.language ?? ""}
              disabled={disabled()}
              change={(language) => void save("voice/select", { language })}
            />
            <If when={preferences().fallback}>
              <Hint
                text={c("languageFallback." + preferences().selected?.location, {
                  language: c(selection()?.language ?? ""),
                })}
              />
            </If>
            <If when={!!preferences().selected}>
              <Text style={{ fontSize: 13, color: colors.text }}>
                {c(preferences().selected?.location === "cloud" ? "cloud" : "local")}
              </Text>
            </If>
            <If when={automatic()}>
              <Hint
                text={c(preferences().officialOrder ? "selection.autoHelp" : "selection.hostOrder")}
              />
            </If>
          </View>
          <Each of={cards()} key={(v) => v.id}>
            {(v) => (
              <PreparationCard v={v()} c={c} store={store} disabled={disabled()} save={save} />
            )}
          </Each>
        </If>
      </View>
      {p.components}
    </ConfigurationPage>
  );
}
