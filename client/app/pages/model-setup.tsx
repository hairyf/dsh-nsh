import { Slot } from "../../inject/slots";
import { OnboardingSlide, SlideAction, SlideDescription, wideSlide } from "./onboarding-layout";
import { computed, effect, Image, platform, safeArea, signal, linkedSignal, Text, View } from "nsh";
import { titleBar } from "nsh/desktop";
import { BackHandler } from "nsh/mobile";
import { Link } from "nsh/base";
import { Button, colors, isDark } from "../../components/gallery-ui/index";
import { cancelModal, modalOpen } from "../../components/native/modal-escape";
import type { DshStore } from "../../shared/app-store";
import { assets } from "../features/providers/brand-assets";
import { AccountDialog } from "../features/sessions/account-footer";
import { createAccount } from "../features/sessions/account-state";
import type { MobileConnection } from "../utils/mobile-connection";
import { translator } from "./layout";
import { Providers } from "./providers";

export function createModelSetup(store: DshStore, connection: MobileConnection) {
  const t = translator(store);
  const host = computed(() => !store.starting() && store.runtime().connected && !store.runtime().safeMode
    ? platform.desktop ? "local" : connection.mode()?.kind : undefined);
  const state = linkedSignal((): "checking" | "setup" | "done" => {
    host();
    return "checking";
  });
  effect(() => {
    const target = host();
    if (!target || state() === "done" || store.catalogPending()) return;
    store.models();
    store.catalogErrors();
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || target !== host()) return;
      if (state() === "checking") store.readCatalog();
      if (store.catalogPending()) return;
      // A failed initial read cannot establish that this host has no configured models.
      // Once setup has started, a failed refresh must leave its retry action available.
      if (store.models().length || (state() === "checking" && store.catalogErrors().length)) {
        state.set("done");
      } else if (target === "remote") {
        state.set("done");
        store.showNotice(t("没有可用模型", "No models available"), t("请在连接的电脑上配置模型。", "Set up a model on the connected computer."), "warning");
      } else state.set("setup");
    });
    return () => { cancelled = true; };
  });
  return computed(() => state() === "setup" && host() === "local");
}

function Login(p: { store: DshStore; onOther: () => void }) {
  const { store } = p, t = translator(store);
  const account = createAccount({ store, t });
  const whale = "data:image/svg+xml," + encodeURIComponent(assets.DeepSeekColor);
  const logoSize = () => (wideSlide() ? 136 : 112);
  const retry = () => account.signedIn() || store.catalogErrors().length > 0;
  const label = () =>
    store.catalogPending()
      ? t("正在检查模型…", "Checking models…")
      : retry()
        ? t("重新检查模型", "Check models again")
        : t("登录 DeepSeek", "Sign in to DeepSeek");
  return (
    <View style={{ flex: 1 }}>
      <OnboardingSlide
        title={t("连接模型服务", "Connect a model provider")}
        panel={
          <Image
            testID="onboarding-whale"
            src={whale}
            style={{
              width: logoSize(),
              height: logoSize(),
              objectFit: "contain",
              tintColor: isDark() ? "#ffffff" : "#000000",
            }}
          />
        }
        actions={
          <View style={{ alignItems: "center", gap: 8 }}>
            <SlideAction
              testID="onboarding-login"
              label={label()}
              busy={store.catalogPending()}
              onPress={() => (retry() ? store.readCatalog(true) : account.start())}
            />
            <Link
              testID="onboarding-other-providers"
              href="/providers"
              openWith="app"
              onOpen={p.onOther}
              accessibilityLabel={t("选择其他提供商", "Choose another provider")}
              style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 0 }}
            >
              <Text style={{ color: colors.accent, fontSize: 15, fontWeight: "500" }}>
                {t("选择其他提供商", "Choose another provider")}
              </Text>
            </Link>
          </View>
        }
      >
        <SlideDescription
          text={
            store.catalogPending()
              ? t("正在获取可用模型，请稍候。", "Loading available models. Please wait.")
              : store.catalogErrors().length
                ? t("暂时无法获取模型，请重试。", "Could not load models. Try again.")
                : account.signedIn()
                  ? t(
                      "已登录，但没有可用模型。请检查提供商设置。",
                      "Signed in, but no models are available. Check provider settings.",
                    )
                  : t(
                      "登录 DeepSeek 开始对话，或使用你已有的模型服务。",
                      "Sign in to DeepSeek to start chatting, or use your existing provider.",
                    )
          }
        />
      </OnboardingSlide>
      <AccountDialog account={account} store={store} t={t} />
    </View>
  );
}

export function ModelSetup(p: { store: DshStore; compact: boolean; connection: MobileConnection }) {
  const providers = signal(false),
    t = translator(p.store);
  const back = () => p.connection.reopenOnboarding();
  effect(() => {
    if (platform.os === "android" && !providers())
      return BackHandler.on("press", () => {
        if (modalOpen()) cancelModal();
        else back();
        return true;
      });
  });
  return (
    <View
      testID="onboarding-model"
      style={{
        flex: 1,
        backgroundColor: colors.background,
        paddingTop: safeArea().top,
        paddingBottom: safeArea().bottom,
      }}
    >
      <If when={platform.desktop}>
        <View desktop={{ windowDrag: true }} style={{ height: titleBar().height || 36 }} />
      </If>
      <If
        when={!providers()}
        else={
          <Providers
            store={p.store}
            compact={p.compact}
            navigate={() => {}}
            onReturn={() => providers.set(false)}
          />
        }
      >
        <If when={!platform.desktop}>
          <View style={{ alignSelf: "flex-start", paddingHorizontal: 12 }}>
            <Button
              testID="onboarding-switch-device"
              variant="ghost"
              icon="back"
              label={t("切换设备", "Switch device")}
              onPress={back}
            />
          </View>
        </If>
        <Slot name="settings.onboarding" store={p.store} owner={{ back }} />
        <Slot
          name="settings.models.sign-in"
          store={p.store}
          owner={{ back, other: () => providers.set(true) }}
        >
          <Login store={p.store} onOther={() => providers.set(true)} />
        </Slot>
      </If>
    </View>
  );
}
