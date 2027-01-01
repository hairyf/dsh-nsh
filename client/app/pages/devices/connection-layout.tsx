import { viewport as windowSize } from "../../../components/native/zoom";
import { type JSX, keyboardFrame, safeArea, Scroll, Text, View } from "nsh";
import { Link, Tab, Tabs } from "nsh/base";
import { colors } from "../../../components/gallery-ui/index";
import { segmentedLook } from "../../../components/gallery-ui/look/tabs";
import { WelcomeLogo } from "../../ui/first-launch";
import { Caption } from "./parts";

const methods = ["scan", "remote", "lan", "ssh"] as const;
export type ConnectionMethod = (typeof methods)[number];

export function ConnectionLayout(p: {
  children: JSX.Element;
  onRunLocal?: () => void;
  zh: boolean;
  method: ConnectionMethod;
  busy: boolean;
  choose: (method: ConnectionMethod) => void;
}) {
  const labels = {
    scan: ["扫码", "Scan"],
    remote: ["远程", "Remote"],
    lan: ["局域网", "LAN"],
    ssh: ["SSH", "SSH"],
  };
  const tabs = segmentedLook({ fill: true });
  const height = () => windowSize().height - keyboardFrame().height;
  const compact = () => height() < 520;
  const inset = () =>
    Math.max(windowSize().width < 360 ? 16 : 24, safeArea().left, safeArea().right);
  const width = () => Math.min(420, windowSize().width - inset() * 2);
  const small = () => height() < 660 || width() < 310;
  const logo = () => (small() ? 36 : 40);
  const title = () => (compact() ? 26 : Math.min(46, Math.floor(width() / 7.2)));
  // Reserve the same space above every form, independent of its fields or rows.
  const top = () =>
    compact() ? 0 : Math.max(0, Math.min(height() * 0.25, height() - 460) - safeArea().top - 16);
  return (
    <Scroll
      testID="app-devices-page"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.background }}
      contentStyle={{
        flexGrow: 1,
        paddingTop: 16,
        paddingBottom: safeArea().bottom + 16,
        paddingHorizontal: inset(),
      }}
    >
      <View
        testID="mobile-onboarding-content"
        style={{ width: "100%", maxWidth: 420, alignSelf: "center", flexGrow: 1, gap: 16 }}
      >
        <View
          style={{
            flexShrink: 0,
            paddingTop: top(),
            paddingBottom: compact() ? 0 : small() ? 6 : 20,
          }}
        >
          <If when={!compact()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Text
                testID="mobile-connection-welcome"
                style={{
                  fontSize: small() ? 36 : 40,
                  fontWeight: "500",
                  lineHeight: logo() + 8,
                  letterSpacing: -0.7,
                  color: colors.muted,
                }}
              >
                {p.zh ? "欢迎使用" : "Welcome to"}
              </Text>
              <WelcomeLogo testID="mobile-connection-logo" size={logo()} />
            </View>
          </If>
          <Text
            testID="mobile-connection-title"
            style={{
              fontSize: title(),
              lineHeight: title() + 8,
              letterSpacing: -1,
              numberOfLines: 1,
              fontWeight: "500",
              color: colors.text,
            }}
          >
            DSH NSH
          </Text>
          <Text
            testID="mobile-connection-description"
            style={{
              marginTop: compact() ? 4 : 10,
              fontSize: 14,
              lineHeight: 20,
              color: colors.muted,
            }}
          >
            {p.zh
              ? "请选择与远端设备相同的登录方式"
              : "Use the same sign-in method as on your remote device."}
          </Text>
        </View>
        <Tabs
          testID="mobile-method-tabs"
          class={tabs.class}
          style={tabs.style}
          indicatorClass={tabs.indicatorClass}
          indicatorStyle={tabs.indicatorStyle}
        >
          <Each of={methods}>
            {(kind) => {
              const selected = () => p.method === kind();
              const label = () => labels[kind()][p.zh ? 0 : 1];
              return (
                <Tab
                  testID={`mobile-method-${kind()}`}
                  selected={selected()}
                  disabled={p.busy}
                  accessibilityLabel={label()}
                  onPress={() => {
                    if (!selected()) p.choose(kind());
                  }}
                  {...tabs.segment({ selected })}
                >
                  <Text {...tabs.label(selected)}>{label()}</Text>
                </Tab>
              );
            }}
          </Each>
        </Tabs>
        <View testID="mobile-connection-form" style={{ gap: 12, flexShrink: 0 }}>
          {p.children}
        </View>
        <View
          style={{
            alignItems: "center",
            justifyContent: "flex-end",
            flexGrow: 1,
            paddingTop: 12,
          }}
        >
          <If
            when={!!p.onRunLocal}
            else={
              <Caption
                center
                text={
                  p.zh
                    ? "此版本无法在手机上运行 DSH，请连接电脑。"
                    : "This build has no local runtime. Connect to a computer to continue."
                }
              />
            }
          >
            <Link
              testID="onboarding-run-local"
              href="/local-install"
              openWith="app"
              onOpen={p.onRunLocal!}
              disabled={p.busy}
              accessibilityLabel={p.zh ? "在手机上运行" : "Run on phone"}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text style={{ color: colors.muted, textAlign: "center", fontSize: 14 }}>
                {p.zh ? "在手机上运行" : "Run on phone"}
              </Text>
            </Link>
          </If>
        </View>
      </View>
    </Scroll>
  );
}
