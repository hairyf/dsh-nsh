import { startupDetail, startupProgress } from "../../../shared/startup-detail";
import { Slot } from "../../../inject/slots";
import { isSshPath, workspaceLabel } from "../../../shared/ssh-workspace";
import { platform, Scroll, signal, Text, View } from "nsh";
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

function greeting(hour: number, zh: boolean) {
  if (hour < 5 || hour >= 23) return zh ? "夜深了" : "It’s late";
  if (hour < 11) return zh ? "早上好" : "Good morning";
  if (hour < 13) return zh ? "中午好" : "Good afternoon";
  if (hour < 18) return zh ? "下午好" : "Good afternoon";
  return zh ? "晚上好" : "Good evening";
}

function Choice(props: { icon: IconName; title: string; onPress: () => void }) {
  return (
    <Press
      onPress={props.onPress}
      accessibilityLabel={props.title}
      style={{
        maxWidth: "100%",
        borderRadius: 8,
        backgroundColor: platform.desktop ? undefined : alpha(colors.text, 0.055),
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
        <Icon name={props.icon} size={15} tint={colors.muted} />
        <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 13, color: colors.text }}>
          {props.title}
        </Text>
        <Icon name="chevron-down" size={16} tint={colors.muted} />
      </View>
    </Press>
  );
}

function suggestions(zh: () => boolean) {
  return [
    {
      icon: "diff",
      title: zh() ? "审查改动" : "Review changes",
      hint: zh() ? "找出可能引起回归的地方" : "Spot potential regressions",
      prompt: zh()
        ? "审查当前未提交的改动，优先找出会导致行为回归的问题。列出文件位置、触发条件和验证方法，先不要改代码。"
        : "Review the uncommitted changes for regressions. Describe where each issue occurs, what triggers it and how to verify it. Do not edit the code yet.",
    },
    {
      icon: "search",
      title: zh() ? "追踪报错" : "Trace an error",
      hint: zh() ? "从日志定位出错的代码" : "Follow the logs to the cause",
      prompt: zh()
        ? "结合下面的报错和项目代码，定位最早出错的位置，给我最短复现步骤和修复建议。报错信息：\n"
        : "Trace the following error through the project to its first point of failure. Give me a minimal reproduction and a suggested fix. Error log:\n",
    },
    {
      icon: "checkbox",
      title: zh() ? "补边界测试" : "Test edge cases",
      hint: zh() ? "覆盖空值、临界值和异常" : "Cover limits and failures",
      prompt: zh()
        ? "看看最近改动的逻辑，找出还没覆盖的边界条件。按现有测试风格补充用例，运行相关测试并说明结果。"
        : "Identify untested edge cases in recently changed code. Add focused tests in the existing style, run them and report the results.",
    },
    {
      icon: "document",
      title: zh() ? "整理交接" : "Prepare a handoff",
      hint: zh() ? "梳理进展和待办事项" : "Summarize work and next steps",
      prompt: zh()
        ? "根据最近的提交和工作区改动，写一份简短的交接说明，分清已完成、待验证和下一步。没有证据的内容请标明。"
        : "Use recent commits and local changes to write a short handoff. Separate completed work, checks still needed and next steps. Flag anything uncertain.",
    },
  ] as const;
}

export function DesktopStarters(props: { store: DshStore }) {
  const { store } = props;
  const zh = () => store.settings().lang === "zh-CN";
  return (
    <View
      testID="app-starter-cards"
      style={{ flexDirection: "row", flexWrap: "wrap", paddingLeft: 9, gap: 6 }}
    >
      <Each of={suggestions(zh)} key={(s) => s.icon}>
        {(s) => (
          <Button
            variant="ghost"
            size="small"
            icon={s().icon}
            label={s().title}
            onPress={() =>
              store.draft.update((d) => (d.trim() ? `${d}\n${s().prompt}` : s().prompt))
            }
          />
        )}
      </Each>
    </View>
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
  const connected = () => !props.startingOnly && store.runtime().connected;
  const shortWindow = () =>
    platform.desktop && connected() && viewport().height < chrome.wideWindow.height;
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
    !platform.desktop && !connected() && props.mobileConnection?.mode()?.kind === "remote";
  const hour = new Date().getHours();
  const workspace = () => {
    const path = store.transcript().cwd;
    const ws = path && store.workspaces().find((w) => w.path === path);
    const name = ws
      ? workspaceLabel(ws)
      : isSshPath(path)
        ? "SSH"
        : path?.split(/[\\/]/).filter(Boolean).pop() || path;
    if (platform.desktop && name) return name;
    return name
      ? zh()
        ? `在「${name}」中`
        : `In “${name}”`
      : zh()
        ? "主机默认目录"
        : "Host default folder";
  };
  const preset = () =>
    store.activeSessionId() ? store.transcript().preset : store.settings().defaultPreset;
  const permission = () =>
    store.activeSessionId() ? store.transcript().permission : store.settings().defaultPermission;
  const tip = signal(0);
  const tips = () =>
    zh()
      ? [
          "点选卡片只会填入草稿，修改后再发送。",
          "只想了解代码？先把权限切换为「只读」。",
          "切换工作区后，先确认目录再开始新任务。",
        ]
      : [
          "Cards fill your draft. Edit it before sending.",
          "Exploring code? Choose Read Only before you start.",
          "Check the folder after switching workspaces.",
        ];
  return (
    <Scroll
      testID={props.startingOnly ? "mode-engine-loading" : "app-chat-empty"}
      style={{ flex: 1 }}
      contentStyle={{
        flexGrow: 1,
        justifyContent: platform.desktop && connected() ? "flex-end" : "center",
      }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 600,
          alignSelf: "center",
          paddingHorizontal: props.compact ? 12 : 16,
          paddingVertical: shortWindow() ? 0 : platform.desktop ? 10 : 24,
          gap: shortWindow() ? 4 : 12,
        }}
      >
        <Slot name="conversation.hero.frame" store={store} owner={{ compact: props.compact }}>
          <Appear>
            <View style={{ alignItems: "center", gap: 8 }}>
              <Slot name="conversation.hero.brand.mark" store={props.store}>
                <If when={!platform.desktop}>
                  <Icon name="spark" size={36} tint={colors.faint} />
                </If>
              </Slot>
              <Slot name="conversation.hero.headline" store={props.store}>
                <Text
                  style={{
                    fontSize: props.compact ? 25 : 31,
                    fontWeight: "600",
                    color: colors.text,
                  }}
                >
                  {platform.desktop
                    ? zh()
                      ? "今天想做点什么？"
                      : "What would you like to do?"
                    : greeting(hour, zh())}
                </Text>
              </Slot>
              <Slot name="conversation.hero.options" store={props.store} />
              <If when={!platform.desktop || !connected()}>
                <Text
                  style={{ fontSize: 15, lineHeight: 22, textAlign: "center", color: colors.muted }}
                >
                  {connected() || mobileRemote()
                    ? zh()
                      ? "今天想做点什么？"
                      : "What would you like to do today?"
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
        <If when={!connected() && !mobileRemote()}>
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
        <If when={connected()}>
          <Appear index={1}>
            <View
              style={{
                alignItems: "center",
                gap: 8,
                ...(platform.desktop
                  ? ({ flexDirection: "row", flexWrap: "wrap", justifyContent: "center" } as const)
                  : {}),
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
                <Choice
                  icon="folder"
                  title={workspace()}
                  onPress={() => store.overlay.set("workspace")}
                />
              </Slot>
              <Slot
                name="conversation.hero.workspace.directoryFlow"
                store={store}
                owner={{ title: workspace() }}
              />
              <View
                style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}
              >
                <Slot
                  name="conversation.hero.agentPreset"
                  store={store}
                  owner={{ preset: preset(), open: () => store.overlay.set("preset") }}
                >
                  <Choice
                    icon="sliders"
                    title={store.choiceName("preset", preset())}
                    onPress={() => store.overlay.set("preset")}
                  />
                </Slot>
                <If when={!platform.desktop}>
                  <Choice
                    icon="lock"
                    title={store.choiceName("permission", permission())}
                    onPress={() => store.overlay.set("permission")}
                  />
                </If>
              </View>
            </View>
          </Appear>
          <If when={!platform.desktop}>
            <Appear index={2}>
              <View
                testID="app-starter-cards"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 10,
                  marginTop: props.compact ? 4 : 16,
                }}
              >
                <Each of={suggestions(zh)} key={(s) => s.icon}>
                  {(s) => (
                    <Press
                      accessibilityLabel={`${s().title}. ${s().hint}`}
                      style={{
                        flexBasis: "46%",
                        flexGrow: 1,
                        borderRadius: 12,
                        backgroundColor: alpha(colors.text, 0.045),
                      }}
                      hoverStyle={{ backgroundColor: alpha(colors.text, 0.085) }}
                      onPress={() =>
                        store.draft.update((d) => (d.trim() ? `${d}\n${s().prompt}` : s().prompt))
                      }
                    >
                      <View style={{ padding: props.compact ? 12 : 16, gap: 6 }}>
                        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                          <Icon name={s().icon} size={16} tint={colors.muted} />
                          <Text
                            style={{
                              flexShrink: 1,
                              fontSize: 14,
                              fontWeight: "600",
                              color: colors.text,
                            }}
                          >
                            {s().title}
                          </Text>
                        </View>
                        <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>
                          {s().hint}
                        </Text>
                      </View>
                    </Press>
                  )}
                </Each>
              </View>
            </Appear>
            <Press
              testID="app-starter-tip"
              accessibilityLabel={zh() ? "下一条技巧" : "Next tip"}
              onPress={() => tip.update((i) => (i + 1) % tips().length)}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 10,
                  minHeight: 36,
                  gap: 8,
                }}
              >
                <Icon name="bulb" size={14} tint={colors.muted} />
                <Text style={{ flex: 1, color: colors.muted, fontSize: 12, lineHeight: 18 }}>
                  {tips()[tip()]}
                </Text>
                <Text
                  style={{ color: colors.muted, fontSize: 12 }}
                >{`${tip() + 1}/${tips().length}`}</Text>
                <Icon name="chevron" size={16} tint={colors.muted} />
              </View>
            </Press>
          </If>
        </If>
      </View>
    </Scroll>
  );
}
