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
  keymap,
  platform,
  reduceMotion,
  safeArea,
  signal,
  Text,
  View,
  type JSX,
  windowSize,
} from "nsh";
import { titleBar } from "nsh/desktop";
import {
  alpha,
  colors,
  CommandKeys,
  focusRing,
  Icon,
  Press,
  pressTransition,
  sheetPanel,
  Tip,
  type IconName,
} from "../../components/gallery-ui";
import type { DshStore } from "../../shared/app-store";
import { chrome } from "../config/layout";
import { searchWidth } from "../utils/geometry";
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

export function TitleBar(props: {
  disabled?: boolean;
  searchShortcut?: string;
  compact: boolean;
  onFold?: () => void;
  onSearch: () => void;
  zh: boolean;
  rail: boolean;
  settings?: boolean;
  modes?: Modes;
  Actions?: () => JSX.Element;
}) {
  const { Actions } = props;
  const actionsWidth = signal(0);
  const modeWidth = signal(0);
  const leftInset = () => titleBar().left / interfaceScale() + (props.rail ? (chrome.sidebar.rail - titleKey.width) / 2 : 10);
  const modeStart = () => leftInset() + (props.onFold ? titleKey.width + 4 : 0);
  const rightInset = () => titleBar().right / interfaceScale();
  const rightEdge = () => rightInset() + actionsWidth() + 20;
  const available = () => viewport().width - 2 * Math.max(rightEdge(), modeStart() + (props.modes ? modeWidth() : 0) + 10);
  const iconOnly = () => props.compact || available() < chrome.search.min;
  const search = () =>
    props.settings
      ? props.zh
        ? "搜索设置"
        : "Search settings"
      : props.zh
        ? "搜索"
        : "Search";
  const hover = () => ({ backgroundColor: colors.sidebarSelected });
  return (
    <View
      desktop={{ windowDrag: true }}
      testID={props.compact ? "desktop-title-drag" : undefined}
      style={{
        height: titleBarHeight(),
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: props.compact ? colors.background : colors.sidebar,
      }}
    >
      <View
        style={{
          position: "absolute",
          left: leftInset(),
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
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
          >
            <Icon name="sidebar" size={16} tint={colors.text} />
          </BaseButton>
        </If>
        <If when={props.modes}>
          {modes => (
            <View testID="desktop-mode-switch" onLayout={({ bounds }) => modeWidth.set(bounds.size.width)}
              style={{ maxWidth: Math.max(0, viewport().width - modeStart() - rightEdge() - titleKey.width - 4) }}>
              <ModeMenu modes={modes()} zh={props.zh} titleBar />
            </View>
          )}
        </If>
        <If when={iconOnly()}>
          <BaseButton
            disabled={props.disabled}
            testID="desktop-search-icon"
            accessibilityLabel={search()}
            tooltip={<Tip label={search()} placement="bottom" />}
            onPress={props.onSearch}
            style={titleKey}
            hoverStyle={hover()}
            focusVisibleStyle={focusRing()}
          >
            <Icon name="search" size={16} tint={colors.text} />
          </BaseButton>
        </If>
      </View>
      <If when={!iconOnly()}>
        <BaseButton
          disabled={props.disabled}
          accessibilityLabel={search()}
          testID="desktop-title-search"
          onPress={props.onSearch}
          style={{
            height: 28,
            width: Math.min(searchWidth(viewport().width), available()),
            paddingHorizontal: 10,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            backgroundColor: alpha(colors.surface, 0.75),
            borderColor: alpha(colors.text, 0.09),
            borderWidth: 0.5,
            borderRadius: 8,
            transitionProperty: "border-color",
            transitionDuration: 120,
          }}
          hoverStyle={{ borderColor: alpha(colors.text, 0.26) }}
        >
          <Icon name="search" size={15} tint={colors.muted} />
          <Text style={{ flex: 1, fontSize: 12, color: colors.muted }}>{search()}</Text>
          <CommandKeys label={keymap.label(props.searchShortcut ?? "mod+k")} />
        </BaseButton>
      </If>
      <View
        testID="desktop-title-actions"
        onLayout={({ bounds }) => actionsWidth.set(bounds.size.width)}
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
      </View>
    </View>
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
export function DetailPanelKey(props: { open: boolean; zh: boolean; action: () => void }) {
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
      testID={props.open ? "panel-collapse" : "chat-panel-key"}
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
      style={{
        flexDirection: "row",
        gap: desktop ? 8 : 6,
        paddingLeft: props.compact ? 12 : 20,
        paddingRight: 12,
        paddingTop: desktop ? 6 : safeArea().top + chatTop,
        paddingBottom: desktop ? 6 : chatBottom,
        minHeight: desktop ? 46 : undefined,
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
      <View style={{ flex: 1 }} />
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
