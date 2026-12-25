import { safeArea, Scroll, signal, Text, View } from "nsh";
import { alpha, Badge, colors, Icon, Press, type IconName } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { AppPage } from "../types/navigation";
import type { MobileConnection } from "../utils/mobile-connection";
import { MobileDevices } from "./devices/mobile-devices";
import { DeviceGlyph } from "./devices/parts";
import { LocalInstall } from "./local-install";

type Step = "welcome" | "choose" | "devices" | "install";
type Choice = "remote" | "local";

function OptionCard(props: {
  testID: string;
  icon?: IconName;
  laptop?: boolean;
  title: string;
  detail: string;
  badge?: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      accessibilityLabel={props.badge ? `${props.title}, ${props.badge}. ${props.detail}` : `${props.title}. ${props.detail}`}
      accessibilityState={{ selected: props.selected }}
      activeStyle={{ backgroundColor: alpha(colors.text, 0.08) }}
      style={{
        borderRadius: 16,
        borderCurve: "continuous",
        padding: 16,
        backgroundColor: alpha(colors.text, props.selected ? 0.055 : 0.03),
        borderWidth: 2,
        borderColor: props.selected ? colors.text : alpha(colors.text, 0.12),
        flexDirection: "row",
        alignItems: "center",
        gap: 14,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          borderCurve: "continuous",
          backgroundColor: alpha(colors.text, 0.07),
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <If when={!!props.laptop} else={<Icon name={props.icon ?? "mobile"} size={21} tint={colors.text} />}>
          <DeviceGlyph name="laptop" size={21} tint={colors.text} />
        </If>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text style={{ fontSize: 16, fontWeight: "600", color: colors.text, flexShrink: 1 }}>{props.title}</Text>
          <If when={!!props.badge}>
            <Badge label={props.badge!} />
          </If>
        </View>
        <Text style={{ fontSize: 13, lineHeight: 18, color: colors.muted }}>{props.detail}</Text>
      </View>
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: props.selected ? 6 : 1.5,
          borderColor: props.selected ? colors.text : alpha(colors.text, 0.3),
          backgroundColor: colors.background,
          flexShrink: 0,
        }}
      />
    </View>
  );
}

export function Onboarding(props: {
  store: DshStore;
  connection: MobileConnection;
  onDone: (target: AppPage) => void;
}) {
  const { store, connection } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const step = signal<Step>("choose");
  const selected = signal<Choice>(connection.mode()?.kind === "local" ? "local" : "remote");

  const goDevices = () => {
    selected.set("remote");
    step.set("devices");
  };

  const handleContinue = () => {
    if (selected() === "local") {
      step.set("install");
    } else {
      goDevices();
    }
  };

  return (
    <If
      when={step() !== "devices"}
      else={
        <View testID="mobile-onboarding-devices" style={{ flex: 1, backgroundColor: colors.background }}>
          <View style={{ paddingTop: safeArea().top, paddingLeft: 8, flexShrink: 0 }}>
            <Press
              testID="onboarding-devices-back"
              onPress={() => step.set("choose")}
              accessibilityLabel={zh() ? "返回" : "Back"}
              hoverStyle={{ backgroundColor: colors.raised }}
              style={{
                height: 44,
                alignSelf: "flex-start",
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 8,
                borderRadius: 8,
              }}
            >
              <Icon name="back" size={18} tint={colors.text} />
              <Text style={{ fontSize: 14, color: colors.text }}>{zh() ? "返回" : "Back"}</Text>
            </Press>
          </View>
          <MobileDevices
            store={store}
            compact
            mobileConnection={connection}
            navigate={(to) => {
              if (to === "chats" && (store.runtime().connected || connection.activeConnected())) {
                props.onDone("chats");
              }
            }}
          />
        </View>
      }
    >
      <If
        when={step() !== "install"}
        else={
          <LocalInstall
            onStart={connection.chooseLocal}
            onLeave={connection.leaveLocalSetup}
            store={store}
            onBack={() => step.set("choose")}
            onDone={() => {
              if (store.runtime().connected || connection.activeConnected()) {
                props.onDone("chats");
              }
            }}
            onSwitchRemote={goDevices}
          />
        }
      >
        <View
          testID="mobile-onboarding"
          style={{
            flex: 1,
            backgroundColor: colors.background,
            paddingTop: safeArea().top + 16,
            paddingBottom: safeArea().bottom + 20,
            paddingHorizontal: 24,
          }}
        >
          <If
            when={step() === "welcome"}
            else={
              <View style={{ flex: 1 }}>
                <View style={{ height: 44, justifyContent: "center", alignItems: "flex-start" }}>
                  <Press
                    testID="onboarding-back"
                    onPress={() => step.set("welcome")}
                    accessibilityLabel={zh() ? "返回" : "Back"}
                    style={{ width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center", marginLeft: -8 }}
                    hoverStyle={{ backgroundColor: colors.raised }}
                  >
                    <Icon name="back" size={20} tint={colors.text} />
                  </Press>
                </View>
                <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, justifyContent: "center", paddingVertical: 16 }}>
                  <View style={{ gap: 28 }}>
                    <View style={{ alignItems: "center", gap: 10 }}>
                      <View
                        style={{
                          width: 56,
                          height: 56,
                          borderRadius: 16,
                          borderCurve: "continuous",
                          backgroundColor: alpha(colors.text, 0.06),
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <DeviceGlyph name="laptop" size={28} tint={colors.text} />
                      </View>
                      <Text style={{ fontSize: 26, fontWeight: "700", color: colors.text, textAlign: "center", letterSpacing: -0.4 }}>
                        {zh() ? "DSH 在哪里运行？" : "Where should DSH run?"}
                      </Text>
                      <Text style={{ fontSize: 14, lineHeight: 20, color: colors.muted, textAlign: "center" }}>
                        {zh() ? "之后随时可以在侧栏切换" : "You can switch anytime from the sidebar"}
                      </Text>
                    </View>

                    <View style={{ gap: 12 }}>
                      <OptionCard
                        testID="onboarding-option-remote"
                        laptop
                        title={zh() ? "连接桌面 / 远程主机" : "Connect to desktop / remote"}
                        badge={zh() ? "推荐" : "Recommended"}
                        detail={zh() ? "通过配对链接、局域网或 SSH 连接电脑上的桌面端" : "Connect to your desktop via pairing link, LAN, or SSH"}
                        selected={selected() === "remote"}
                        onPress={() => selected.set("remote")}
                      />
                      <OptionCard
                        testID="onboarding-option-local"
                        icon="mobile"
                        title={zh() ? "本机运行" : "This device"}
                        detail={zh() ? "下载并安装运行环境，在本机独立运行（约 750 MB 存储）" : "Download and install the local runtime on this device (~750 MB)"}
                        selected={selected() === "local"}
                        onPress={() => selected.set("local")}
                      />
                    </View>
                  </View>
                </Scroll>
                <View style={{ paddingTop: 12 }}>
                  <Press
                    testID="onboarding-continue"
                    onPress={handleContinue}
                    accessibilityLabel={zh() ? "继续" : "Continue"}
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
                      {zh() ? "继续" : "Continue"}
                    </Text>
                  </Press>
                </View>
              </View>
            }
          >
            <View style={{ flex: 1 }}>
              <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 14, paddingHorizontal: 8 }}>
                <View
                  style={{
                    width: 84,
                    height: 84,
                    borderRadius: 24,
                    borderCurve: "continuous",
                    backgroundColor: alpha(colors.text, 0.06),
                    alignItems: "center",
                    justifyContent: "center",
                    marginBottom: 12,
                  }}
                >
                  <Icon name="spark" size={52} tint={colors.text} />
                </View>
                <Text style={{ fontSize: 13, fontWeight: "600", letterSpacing: 3.5, color: colors.muted }}>DSH</Text>
                <Text style={{ fontSize: 28, fontWeight: "700", letterSpacing: -0.5, color: colors.text, textAlign: "center" }}>
                  {zh() ? "DeepSeek Harness 移动端" : "DeepSeek Harness Mobile"}
                </Text>
                <Text style={{ fontSize: 15, lineHeight: 22, color: colors.muted, textAlign: "center", maxWidth: 320 }}>
                  {zh() ? "随时连接桌面端，或在手机本地运行" : "Connect to your desktop or run locally on your device"}
                </Text>
              </View>
              <View style={{ gap: 12 }}>
                <Press
                  testID="onboarding-start"
                  onPress={() => step.set("choose")}
                  accessibilityLabel={zh() ? "开始" : "Get started"}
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
                    {zh() ? "开始" : "Get started"}
                  </Text>
                </Press>
                <Text style={{ fontSize: 12, color: colors.faint, textAlign: "center" }}>
                  {zh() ? "DeepSeek Harness · 统一工作空间" : "DeepSeek Harness · Unified workspace"}
                </Text>
              </View>
            </View>
          </If>
        </View>
      </If>
    </If>
  );
}
