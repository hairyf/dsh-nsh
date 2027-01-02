import { ChatLayout } from "../features/chat/layout";
import { workspaceOfflineReason } from "../features/ssh-workspace/active";
import { Slot } from "../../inject/slots";
import type { DetailLayout } from "./detail-layout";
import { BreadcrumbItem } from "../ui/breadcrumb";
import { UpdateAction } from "./app-update";
import { ModeMenu, type Modes } from "./modes";
import { glass, ModelTrigger } from "../ui/conversation-trigger";
import { Button as BaseButton } from "nsh/base";
import { getActiveAppPlugins } from "../../inject/app";
import {
  computed,
  context,
  platform,
  reduceMotion,
  safeArea,
  View,
  type JSX,
  windowSize,
} from "nsh";
import { currentWindow, titleBar, type WindowControl } from "nsh/desktop";
import {
  alpha,
  colors,
  focusRing,
  Icon,
  Press,
  pressTransition,
  sheetPanel,
  tints,
  Tip,
  type IconName,
} from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { chrome } from "../config/layout";
import { interfaceScale, viewport } from "../../components/native/zoom";

export function sidebarSheetStyle() {
  const { width } = windowSize();
  return {
    ...sheetPanel("left"),
    backgroundColor: colors.sidebar,
    paddingHorizontal: 0,
    width: Math.min(platform.desktop ? width - 44 : width * 0.85, 340),
  };
}

export function titleBarHeight() {
  return Math.max(chrome.titleHeight, titleBar().height / interfaceScale());
}

// The chat title and docked workspace share the native title row with the shell.
// Insets are measured in logical units so they follow zoom and plugin actions.
export const TitleInsets = context<{ left(): number; right(): number }>({
  left: () => 0,
  right: () => 0,
});

export function TitleBar(props: {
  shared?: boolean;
  onLeft: (edge: number) => void;
  onRight: (width: number) => void;
  rightWidth: number;
  disabled?: boolean;
  compact: boolean;
  onFold?: () => void;
  zh: boolean;
  rail: boolean;
  modes?: Modes;
  Actions?: () => JSX.Element;
}) {
  const { Actions } = props;
  const leftInset = () =>
    titleBar().left / interfaceScale() +
    (props.rail ? (chrome.sidebar.rail - titleKey.width) / 2 : 10);
  const gap = () => (props.rail ? (chrome.sidebar.rail - titleKey.width) / 2 + 12 : 4);
  const modeStart = () => leftInset() + (props.onFold ? titleKey.width + gap() : 0);
  const rightInset = () => titleBar().right / interfaceScale();
  const rightEdge = () => rightInset() + props.rightWidth + 20;
  const available = () => viewport().width - modeStart() - rightEdge();
  const hover = () => ({ backgroundColor: colors.sidebarSelected });
  return (
    <View
      desktop={{ windowDrag: !props.shared }}
      testID={props.compact ? "desktop-title-drag" : undefined}
      style={{
        position: "absolute",
        pointerEvents: props.shared ? "box-none" : "auto",
        top: 0,
        left: 0,
        right: 0,
        height: titleBarHeight(),
        justifyContent: "center",
        alignItems: "center",
      }}
    >
      <View
        onLayout={({ bounds }) => props.onLeft(bounds.size.width + leftInset())}
        style={{
          position: "absolute",
          left: leftInset(),
          flexDirection: "row",
          alignItems: "center",
          gap: gap(),
        }}
      >
        <If when={!!props.onFold}>
          <BaseButton
            disabled={props.disabled}
            testID={props.compact ? "chat-open-drawer" : "desktop-fold"}
            accessibilityLabel={
              props.compact
                ? props.zh
                  ? "对话"
                  : "Chats"
                : props.zh
                  ? "切换侧栏"
                  : "Toggle sidebar"
            }
            onPress={props.onFold}
            style={titleKey}
            hoverStyle={hover()}
            focusVisibleStyle={focusRing()}
          >
            <Icon name="sidebar" size={16} tint={colors.text} />
          </BaseButton>
        </If>
        <If when={props.modes}>
          {(modes) => (
            <View testID="desktop-mode-switch" style={{ maxWidth: Math.max(0, available()) }}>
              <ModeMenu modes={modes()} zh={props.zh} titleBar />
            </View>
          )}
        </If>
      </View>
      <View
        testID="desktop-title-actions"
        onLayout={({ bounds }) => props.onRight(bounds.size.width)}
        style={{
          position: "absolute",
          right: rightInset() + 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        }}
      >
        <UpdateAction zh={props.zh} disabled={props.disabled} />
        {Actions && <Actions />}
        {platform.os === "windows" && <WindowButtons zh={props.zh} />}
      </View>
    </View>
  );
}

// NSH maps these hit targets to native caption actions, including closePress and Snap Layouts.
function WindowButtons(p: { zh: boolean }) {
  const win = currentWindow();
  const maximized = () => win.state()?.mode === "maximized";
  const button = (control: WindowControl, label: () => string, glyph: JSX.Element) => (
    <View
      testID={"window-" + control}
      desktop={{ windowControl: control }}
      role="button"
      accessibilityLabel={label()}
      tooltip={<Tip label={label()} placement="bottom" />}
      style={titleKey}
      hoverStyle={{
        backgroundColor: control === "close" ? tints.danger : alpha(colors.text, 0.06),
      }}
    >
      {glyph}
    </View>
  );
  return (
    <>
      {button(
        "minimize",
        () => (p.zh ? "最小化" : "Minimize"),
        <Icon name="minus" size={16} tint={colors.text} />,
      )}
      {button(
        "maximize",
        () => (maximized() ? (p.zh ? "还原" : "Restore") : p.zh ? "最大化" : "Maximize"),
        <If
          when={maximized()}
          else={
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 1.5,
                borderWidth: 1,
                borderColor: colors.text,
              }}
            />
          }
        >
          <Icon name="copy" size={16} tint={colors.text} />
        </If>,
      )}
      {button(
        "close",
        () => (p.zh ? "关闭" : "Close"),
        <Icon name="close" size={16} tint={colors.text} />,
      )}
    </>
  );
}

const keySize = 34;

const titleKey = {
  width: 28,
  height: 28,
  borderRadius: 6,
  alignItems: "center",
  justifyContent: "center",
} as const;

export function GlassKey(props: {
  label: string;
  icon: IconName | (() => JSX.Element);
  expanded?: boolean;
  titleBar?: boolean;
  action?: () => void;
  testID?: string;
}) {
  const Glyph = (p: { size: number }) => typeof props.icon === "function"
    ? props.icon()
    : <Icon name={props.icon} size={p.size} tint={colors.text} />;
  if (ChatLayout() === "desktop") {
    return (
      <BaseButton
        testID={props.testID}
        accessibilityLabel={props.label}
        expanded={props.expanded}
        tooltip={<Tip label={props.label} placement="bottom" />}
        onPress={props.action}
        hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
        activeStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
        focusVisibleStyle={focusRing()}
        style={{
          ...(props.titleBar
            ? titleKey
            : {
                width: keySize,
                height: keySize,
                borderRadius: 8,
                alignItems: "center" as const,
                justifyContent: "center" as const,
              }),
          backgroundColor: props.expanded ? colors.sidebarSelected : "transparent",
          ...(reduceMotion() ? {} : pressTransition("background-color")),
        }}
      >
        <Glyph size={props.titleBar ? 16 : 18} />
      </BaseButton>
    );
  }
  return (
    <Press
      testID={props.testID}
      onPress={() => props.action?.()}
      accessibilityLabel={props.label}
      style={{ ...glass(), width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
    >
      <Glyph size={20} />
    </Press>
  );
}

const chatTop = 12,
  chatHeaderHeight = 44,
  chatBottom = 8;
export const workspaceHeader = {
  height: chatTop + chatHeaderHeight + chatBottom,
  paddingTop: chatTop,
  paddingBottom: chatBottom,
};
export function DetailPanelKey(props: {
  open: boolean;
  zh: boolean;
  action: () => void;
  testID?: string;
}) {
  const label = () =>
    props.open
      ? props.zh
        ? "收起工作区"
        : "Collapse workspace"
      : props.zh
        ? "打开工作区"
        : "Open workspace";
  return (
    <BaseButton
      testID={props.testID ?? (props.open ? "panel-collapse" : "chat-panel-key")}
      accessibilityLabel={label()}
      expanded={props.open}
      tooltip={<Tip label={label()} placement="bottom" />}
      onPress={props.action}
      hoverStyle={{ backgroundColor: alpha(colors.text, 0.06) }}
      activeStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
      focusVisibleStyle={focusRing()}
      style={{
        ...titleKey,
        backgroundColor: "transparent",
        ...(reduceMotion() ? {} : pressTransition("background-color")),
      }}
    >
      <View style={{ transform: [{ scaleX: -1 }] }}>
        <Icon name="sidebar" size={16} tint={colors.text} />
      </View>
    </BaseButton>
  );
}

export function ModelSelector(props: { store: DshStore; dock?: boolean }) {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  const label = () =>
    store.currentModel()?.label ||
    (store.activeSessionId()
      ? (store.conversation ?? store.transcript)().model
      : store.settings().defaultModel) ||
    (zh() ? "模型" : "Model");
  return (
    <Slot
      name="conversation.input.model"
      store={store}
      owner={{ label: label(), open: () => store.overlay.set("model") }}
    >
      <>
        <Slot
          name="conversation.input.model.teamIcon"
          store={store}
          owner={{ model: store.currentModel() }}
        />
        <Slot
          name="conversation.input.model.label"
          store={store}
          owner={{ model: store.currentModel(), label: label() }}
        >
          <ModelTrigger
            testID="chat-model"
            label={label()}
            dock={props.dock}
            accessibilityLabel={zh() ? "选择模型" : "Choose model"}
            onPress={() => store.overlay.set("model")}
          />
        </Slot>
      </>
    </Slot>
  );
}

export function ConversationBar(props: {
  store: DshStore;
  compact: boolean;
  menu: () => void;
  details: DetailLayout;
  create: () => void;
}) {
  const { store, details } = props;
  const desktop = ChatLayout() === "desktop";
  const insets = TitleInsets();
  const docked = () => details.shown() && details.wide();
  const titleStart = () => Math.max(props.compact ? 12 : 20, desktop ? insets.left() : 0);
  const zh = () => store.settings().lang === "zh-CN";
  const title = () => store.transcript().title || (zh() ? "新对话" : "New chat");
  const remoteStatus = () => {
    switch (workspaceOfflineReason(store)) {
      case "reconnecting":
        return zh() ? " · 正在重新连接" : " · Reconnecting";
      case "disconnected":
        return zh() ? " · 远程连接已断开" : " · Remote disconnected";
      default:
        return "";
    }
  };
  const parent = computed(() => {
    const sessions = store.sessions();
    const id = sessions.find((item) => item.id === store.activeSessionId())?.parentSessionId;
    return id ? sessions.find((item) => item.id === id) : undefined;
  });
  const child = () => {
    if (parent()) return title();
    const request = details.workspaceRequest();
    const id = request?.instanceKey && request.agentId;
    if (!id || !details.shown() || !details.wide()) return "";
    const agent = store.transcript().subagents.find((item) => item.id === id);
    return agent?.role || agent?.name || agent?.id || "";
  };
  const selectMain = () => {
    const main = parent();
    if (main) store.selectSession(main.id);
    else details.toggle();
  };
  return (
    <View
      testID="chat-conversation-bar"
      desktop={{ windowDrag: desktop }}
      style={{
        flexDirection: "row",
        gap: desktop ? 8 : 6,
        paddingLeft: titleStart(),
        paddingRight: desktop && !docked() ? insets.right() + 2 : 12,
        paddingTop: desktop ? 0 : safeArea().top + chatTop,
        paddingBottom: desktop ? 0 : chatBottom,
        height: desktop ? titleBarHeight() : undefined,
        alignItems: "center",
      }}
    >
      <If when={props.compact && !desktop}>
        <GlassKey
          testID="chat-open-drawer"
          icon="sidebar"
          label={zh() ? "对话" : "Chats"}
          action={props.menu}
        />
      </If>
      <View
        style={{
          flexDirection: "row",
          gap: 1,
          alignItems: "center",
          flexShrink: 1,
          minWidth: 0,
          maxWidth: 520,
        }}
      >
        <BreadcrumbItem
          testID="chat-title-pill"
          label={(parent()?.title || title()) + (desktop ? remoteStatus() : "")}
          current={!child()}
          truncate
          onPress={store.activeSessionId() ? selectMain : undefined}
          icon={
            <Each
              of={
                store.activeSessionId()
                  ? getActiveAppPlugins(store).filter(
                      (p) => p.mountPoints.includes("app.session.header") && p.sessionBadge,
                    )
                  : []
              }
              key={(p) => p.meta.id}
            >
              {(p) =>
                p().sessionBadge!({ store, sessionId: store.activeSessionId()!, header: true })
              }
            </Each>
          }
        />
        <If when={!!child()}>
          <BreadcrumbItem testID="chat-agent-title" label={child()} separator current truncate />
        </If>
      </View>
      <View style={{ flex: 1, minWidth: desktop ? 24 : 0 }} />
      <Slot name="sidebar.toggle.badge" store={store} />
      <Slot name="conversation.header.leading" store={store} />
      <Slot
        name="conversation.session.header.lineage"
        store={store}
        owner={{ parent: parent(), child: child() }}
      />
      <Slot name="conversation.session.header.views.actions" store={store} owner={{ details }} />
      <Slot name="conversation.session.header.actions" store={store} />
      <Slot name="conversation.session.header.utilities" store={store} />
      <Slot name="conversation.session.header.corner" store={store} owner={{ details }} />
      <If when={!desktop}>
        <ModelSelector store={store} />
      </If>
      <If when={!desktop && !!store.activeSessionId()}>
        <GlassKey testID="chat-header-new" icon="plus" action={props.create} label={zh() ? "新对话" : "New chat"} />
      </If>
    </View>
  );
}
