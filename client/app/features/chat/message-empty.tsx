import { ChatLayout } from "./layout";
import { startupDetail, startupProgress } from "../../../shared/startup-detail";
import { Slot } from "../../../inject/slots";
import { isSshPath, workspaceLabel } from "../../../shared/ssh-workspace";
import { appIconUri } from "../../ui/app-icon";
import { Image, platform, Scroll, Text, View } from "nsh";
import { viewport } from "../../../components/native/zoom";
import { chrome } from "../../config/layout";
import {
  alpha,
  Appear,
  Button,
  colors,
  Icon,
  type IconName,
  Press,
  Spinner,
} from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import type { MobileConnection } from "../../utils/mobile-connection";

const welcomeLogoSize = 32;

function greeting(hour: number, zh: boolean) {
  if (hour < 5 || hour >= 23) return zh ? "夜深了" : "It’s late";
  if (hour < 11) return zh ? "早上好" : "Good morning";
  if (hour < 13) return zh ? "中午好" : "Good afternoon";
  if (hour < 18) return zh ? "下午好" : "Good afternoon";
  return zh ? "晚上好" : "Good evening";
}

export function DraftChoice(props: {
  icon?: IconName;
  testID?: string;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  return (
    <Press
      onPress={props.onPress}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      style={{
        maxWidth: "100%",
        borderRadius: 8,
        backgroundColor: ChatLayout() === "desktop" ? undefined : alpha(colors.text, 0.055),
      }}
      hoverStyle={{ backgroundColor: alpha(colors.text, 0.1) }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 13,
          minHeight: 36,
          gap: 7,
        }}
      >
        <If when={props.icon}>
          <Icon name={props.icon!} size={15} tint={colors.muted} />
        </If>
        <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 13, color: colors.text }}>
          {props.label}
        </Text>
        <Icon name="chevron-down" size={16} tint={colors.muted} />
      </View>
    </Press>
  );
}

export function DraftChoices(props: { store: DshStore }) {
  const desktop = ChatLayout() === "desktop";
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const workspace = () => {
    const path = store.transcript().cwd;
    const ws = path && store.workspaces().find((w) => w.path === path);
    const name = ws
      ? workspaceLabel(ws, zh() ? "默认工作区" : "Default workspace")
      : isSshPath(path)
        ? "SSH"
        : path?.split(/[\\/]/).filter(Boolean).pop() || path;
    if (desktop && name) return name;
    return name
      ? zh()
        ? `在「${name}」中`
        : `In “${name}”`
      : zh()
        ? "主机默认目录"
        : "Host default folder";
  };
  const preset = () =>
    store.activeSessionId() ? store.conversation().preset : store.settings().defaultPreset;
  return (
    <Appear index={1}>
      <View
        testID="draft-choices"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: desktop ? "flex-start" : "center",
          alignItems: "center",
          maxWidth: "100%",
          gap: 8,
        }}
      >
        <Slot
          name="conversation.hero.workspace.mark"
          store={store}
          owner={{ title: workspace() }}
        />
        <Slot
          name="conversation.hero.workspace"
          store={store}
          owner={{ title: workspace(), open: () => store.overlay.set("workspace") }}
        >
          <DraftChoice
            icon="folder"
            label={workspace()}
            onPress={() => store.overlay.set("workspace")}
          />
        </Slot>
        <Slot
          name="conversation.hero.workspace.directoryFlow"
          store={store}
          owner={{ title: workspace() }}
        />
        <Slot
          name="conversation.hero.agentPreset"
          store={store}
          owner={{ preset: preset(), open: () => store.overlay.set("preset") }}
        >
          <DraftChoice
            icon="sliders"
            label={store.choiceName("preset", preset())}
            onPress={() => store.overlay.set("preset")}
          />
        </Slot>
      </View>
    </Appear>
  );
}

export function MessageEmpty(props: {
  store: DshStore;
  compact: boolean;
  mobileConnection?: MobileConnection;
  startingOnly?: boolean;
}) {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const desktop = ChatLayout() === "desktop";
  const connected = () => !props.startingOnly && store.runtime().connected;
  const shortWindow = () => desktop && connected() && viewport().height < chrome.wideWindow.height;
  const starting = () =>
    props.startingOnly ||
    store.starting() ||
    ["starting", "detecting", "downloading"].includes(store.runtime().phase);
  const startingLabel = () => {
    const progress =
      store.starting() && startupProgress(store.progress?.(), (cn, en) => (zh() ? cn : en));
    return (
      progress ||
      (zh() ? (props.startingOnly ? "正在加载内核…" : "正在启动引擎…") : "Starting engine…")
    );
  };
  const mobileRemote = () =>
    !desktop && !connected() && props.mobileConnection?.mode()?.kind === "remote";
  const hour = new Date().getHours();
  return (
    <Scroll
      testID={props.startingOnly ? "mode-engine-loading" : "app-chat-empty"}
      style={{ flex: 1 }}
      contentStyle={{
        flexGrow: 1,
        justifyContent: desktop && connected() ? "flex-end" : "center",
      }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 600,
          alignSelf: "center",
          paddingHorizontal: props.compact ? 12 : 16,
          paddingVertical: shortWindow() ? 0 : desktop ? 10 : 24,
          gap: shortWindow() ? 4 : 12,
        }}
      >
        <Slot name="conversation.hero.frame" store={store} owner={{ compact: props.compact }}>
          <Appear>
            <View style={{ alignItems: "center", gap: 8 }}>
              <Slot name="conversation.hero.brand.mark" store={props.store}>
                <If when={!desktop}>
                  <Icon name="spark" size={36} tint={colors.faint} />
                </If>
              </Slot>
              <Slot name="conversation.hero.headline" store={props.store}>
                <View
                  testID="welcome-heading"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    maxWidth: "100%",
                    gap: 10,
                  }}
                >
                  <If when={desktop && connected()}>
                    <Image
                      testID="welcome-logo"
                      src={appIconUri}
                      accessible={false}
                      style={{
                        width: welcomeLogoSize,
                        height: welcomeLogoSize,
                        objectFit: "contain",
                        // Windows centers the line box slightly above the visible glyphs.
                        top: platform.os === "windows" ? (zh() ? 1 : 2) : 0,
                      }}
                    />
                  </If>
                  <Text
                    style={{
                      flexShrink: 1,
                      textAlign: "center",
                      fontSize: desktop ? (props.compact ? 23 : 27) : props.compact ? 25 : 31,
                      lineHeight: desktop && connected() ? welcomeLogoSize : undefined,
                      fontWeight: "600",
                      color: colors.text,
                    }}
                  >
                    {desktop
                      ? zh()
                        ? "今天想做点什么？"
                        : "What would you like to do?"
                      : greeting(hour, zh())}
                  </Text>
                </View>
              </Slot>
              <Slot name="conversation.hero.options" store={props.store} />
              <If when={!desktop || !connected()}>
                <Text
                  style={{ fontSize: 15, lineHeight: 22, textAlign: "center", color: colors.muted }}
                >
                  {connected() || mobileRemote()
                    ? zh()
                      ? "今天想做点什么？"
                      : "How can I help?"
                    : starting()
                      ? startingLabel()
                      : zh()
                        ? "引擎未连接"
                        : "Engine not connected"}
                </Text>
              </If>
            </View>
          </Appear>
        </Slot>
        <If
          when={
            !connected() &&
            !mobileRemote() &&
            (desktop || !props.mobileConnection || props.mobileConnection.ready() || starting())
          }
        >
          <View style={{ alignItems: "center", gap: 12 }}>
            <If
              when={starting()}
              else={
                <Button
                  label={zh() ? "重新连接" : "Reconnect"}
                  onPress={() => store.ensureRuntime(store.settings().safeMode)}
                />
              }
            >
              <Spinner size={18} tint={colors.muted} />
            </If>
            <If when={!starting() && store.runtime().lastError}>
              <Text
                style={{
                  fontSize: 13,
                  color: colors.muted,
                  textAlign: "center",
                  userSelect: "text",
                }}
              >
                {startupDetail(store.runtime().lastError)}
              </Text>
            </If>
          </View>
        </If>
        <If when={!desktop && connected()}>
          <DraftChoices store={store} />
        </If>
      </View>
    </Scroll>
  );
}
