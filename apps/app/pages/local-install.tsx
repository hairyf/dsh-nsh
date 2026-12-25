import { startupDetail } from "../utils/startup-detail";
import { BackHandler } from "nsh/mobile";
import { effect, platform, safeArea, Scroll, signal, Text, View } from "nsh";
import { alpha, colors, Icon, Press, Spinner, type IconName } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";

function FactRow(props: { icon: IconName; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 }}>
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 10,
          backgroundColor: alpha(colors.text, 0.06),
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon name={props.icon} size={17} tint={colors.text} />
      </View>
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: colors.text }}>{props.text}</Text>
    </View>
  );
}

/**
 * Refork of dsh-go's LocalInstallPage + RuntimeSetupPage:
 * 1. Confirm what installing the local runtime takes
 * 2. Trigger download/install and show progress or failure with retry & remote fallback
 */
export function LocalInstall(props: {
  store: DshStore;
  onStart?: () => void;
  onLeave?: () => void;
  onBack: () => void;
  onDone: () => void;
  onSwitchRemote: () => void;
}) {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const confirmed = signal(false);
  const leave = (next: () => void) => {
    props.onLeave?.();
    next();
  };
  effect(() => {
    if (platform.os === "android") return BackHandler.on("press", () => {
      leave(props.onBack);
      return true;
    });
  });
  const error = () => store.startupFailure()?.message || store.runtime().lastError;

  const startInstall = () => {
    confirmed.set(true);
    if (props.onStart) props.onStart();
    else store.ensureRuntime(store.settings().safeMode);
  };

  const launchFailed = () => /could not launch dsh|android denied|dsh exited|dsh did not provide/i.test(error() ?? "");
  const progress = () => store.progress();
  const starting = () => store.starting() || ["starting", "detecting", "downloading"].includes(store.runtime().phase);
  const connected = () => store.runtime().connected;
  const failed = () => confirmed() && !starting() && !connected() && !!error();

  return (
    <View
      testID="mobile-local-install"
      style={{
        flex: 1,
        backgroundColor: colors.background,
        paddingTop: safeArea().top + 16,
        paddingBottom: safeArea().bottom + 20,
        paddingHorizontal: 24,
      }}
    >
      <View style={{ height: 44, justifyContent: "center", alignItems: "flex-start" }}>
        <Press
          testID="local-install-back"
          onPress={() => leave(props.onBack)}
          accessibilityLabel={zh() ? "返回" : "Back"}
          style={{ width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", marginLeft: -8 }}
          hoverStyle={{ backgroundColor: colors.raised }}
        >
          <Icon name="back" size={20} tint={colors.text} />
        </Press>
      </View>

      <If
        when={!confirmed()}
        else={
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 18, paddingHorizontal: 8 }}>
            <If when={connected()} else={
              <If when={failed()} else={
                <View style={{ alignItems: "center", gap: 16 }}>
                  <View
                    style={{
                      width: 72,
                      height: 72,
                      borderRadius: 36,
                      backgroundColor: alpha(colors.text, 0.06),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Spinner size={28} tint={colors.text} />
                  </View>
                  <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text, textAlign: "center" }}>
                    {zh() ? "正在准备本机运行环境…" : "Preparing local runtime…"}
                  </Text>
                  <Text style={{ fontSize: 14, color: colors.muted, textAlign: "center" }}>
                    {progress()
                      ? `${progress()!.percent}% · ${progress()!.message}`
                      : (zh() ? "正在检测并下载所需运行时组件" : "Checking and downloading required runtime components")}
                  </Text>
                </View>
              }>
                <View testID="local-install-error" style={{ alignItems: "center", gap: 14, width: "100%" }}>
                  <View
                    style={{
                      width: 68,
                      height: 68,
                      borderRadius: 34,
                      backgroundColor: alpha(colors.text, 0.07),
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon name="diagnostics" size={30} tint={colors.text} />
                  </View>
                  <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text, textAlign: "center" }}>
                    {launchFailed() ? (zh() ? "运行时启动失败" : "Runtime failed to start") : (zh() ? "安装未完成" : "Installation incomplete")}
                  </Text>
                  <Text style={{ fontSize: 13, lineHeight: 20, color: colors.muted, textAlign: "center", maxWidth: 320 }}>
                    {startupDetail(error())}
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint, textAlign: "center", maxWidth: 320 }}>
                    {launchFailed() ? (zh() ? "运行时已下载，无需重新下载。" : "The runtime is already downloaded. No new download is needed.") : (zh() ? "请检查网络和可用存储空间，然后重试。" : "Check your connection and available storage, then retry.")}
                  </Text>
                </View>
              </If>
            }>
              <View style={{ alignItems: "center", gap: 12 }}>
                <View
                  style={{
                    width: 68,
                    height: 68,
                    borderRadius: 34,
                    backgroundColor: colors.text,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="check" size={32} tint={colors.background} />
                </View>
                <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>
                  {zh() ? "运行环境已就绪" : "Runtime ready"}
                </Text>
              </View>
            </If>
          </View>
        }
      >
        <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, justifyContent: "center", paddingVertical: 16 }}>
          <View style={{ gap: 24 }}>
            <View style={{ alignItems: "center", gap: 10 }}>
              <View
                style={{
                  width: 58,
                  height: 58,
                  borderRadius: 16,
                  borderCurve: "continuous",
                  backgroundColor: alpha(colors.text, 0.06),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="mobile" size={28} tint={colors.text} />
              </View>
              <Text style={{ fontSize: 26, fontWeight: "700", color: colors.text, textAlign: "center", letterSpacing: -0.4 }}>
                {zh() ? "安装本机运行环境" : "Install local runtime"}
              </Text>
              <Text style={{ fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: "center", maxWidth: 320 }}>
                {zh()
                  ? "下载后即可在本机独立运行 DeepSeek Harness，无需连接电脑。"
                  : "Download the runtime to run DeepSeek Harness right on this device without a desktop host."}
              </Text>
            </View>

            <View style={{ backgroundColor: alpha(colors.text, 0.035), borderRadius: 16, padding: 16, gap: 4 }}>
              <FactRow icon="storage" text={zh() ? "预计需要约 750 MB 可用存储空间" : "Requires around 750 MB of free storage"} />
              <FactRow icon="layers" text={zh() ? "运行时约占用 400 MB 内存" : "Uses around 400 MB of memory while running"} />
              <FactRow icon="lock" text={zh() ? "所有对话与数据保存在本机，可随时切换至远程主机" : "Data stays on this device; switch to remote anytime"} />
            </View>
          </View>
        </Scroll>
      </If>

      <View style={{ gap: 10, paddingTop: 12 }}>
        <If when={!confirmed()}>
          <Press
            testID="local-install-start"
            onPress={startInstall}
            accessibilityLabel={zh() ? "下载并安装" : "Download and install"}
            style={{
              height: 48,
              borderRadius: 14,
              borderCurve: "continuous",
              backgroundColor: colors.text,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: "600", color: colors.background }}>
              {zh() ? "下载并安装" : "Download and install"}
            </Text>
          </Press>
        </If>
        <If when={confirmed() && connected()}>
          <Press
            testID="local-install-done"
            onPress={props.onDone}
            accessibilityLabel={zh() ? "进入对话" : "Open chats"}
            style={{
              height: 48,
              borderRadius: 14,
              borderCurve: "continuous",
              backgroundColor: colors.text,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: "600", color: colors.background }}>
              {zh() ? "进入对话" : "Open chats"}
            </Text>
          </Press>
        </If>
        <If when={failed()}>
          <Press
            testID="local-install-retry"
            onPress={startInstall}
            accessibilityLabel={zh() ? "重试安装" : "Retry install"}
            style={{
              height: 48,
              borderRadius: 14,
              borderCurve: "continuous",
              backgroundColor: colors.text,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: "600", color: colors.background }}>
              {zh() ? "重试" : "Retry"}
            </Text>
          </Press>
        </If>
        <Press
          testID="local-install-remote"
          onPress={() => leave(props.onSwitchRemote)}
          accessibilityLabel={zh() ? "改用远程主机" : "Use remote desktop instead"}
          style={{
            height: 44,
            borderRadius: 14,
            backgroundColor: alpha(colors.text, 0.055),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 15, fontWeight: "500", color: colors.text }}>
            {zh() ? "改用远程主机" : "Use remote desktop instead"}
          </Text>
        </Press>
      </View>
    </View>
  );
}
