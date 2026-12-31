import { viewport as windowSize } from "../../../components/native/zoom";
import { computed, platform, Scroll, signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import { colors, Icon, Press, progressLook } from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { getActiveAppPlugins } from "../../../inject/app";
import { Slot } from "../../../inject/slots";
import { SessionActivity } from "./session-activity";
import { ModelSelector } from "../../shell/chrome";
import {
  DockChoice,
  dockRow as row,
  dockSurface,
  PermissionTrigger,
} from "../../ui/conversation-trigger";
export { dockSurface } from "../../ui/conversation-trigger";

function TodoStrip(props: { store: DshStore }) {
  const { store } = props;
  const expanded = signal<string | null>(null);
  const open = () => !!store.activeSessionId() && expanded() === store.activeSessionId();
  const todos = () => store.conversation().todos;
  const done = (status: string) => status === "completed" || status === "done";
  const current = (status: string) => status === "in_progress" || status === "active";
  const count = computed(() => todos().filter((t) => done(t.status)).length);
  const progress = () => (todos().length ? (100 * count()) / todos().length : 0);
  const label = computed(() => {
    const zh = store.settings().lang === "zh-CN";
    const item = todos().find((t) => current(t.status)) ?? todos().find((t) => !done(t.status));
    if (!item) return zh ? "全部完成" : "All done";
    const active = current(item.status) && store.conversation().running;
    return (active ? (zh ? "正在：" : "Now: ") : zh ? "下一步：" : "Next: ") + item.title;
  });
  return (
    <View style={dockSurface(12)}>
      <Press onPress={() => expanded.set(open() ? null : store.activeSessionId())} style={row}>
        <Icon name="checkbox" size={18} tint={colors.muted} />
        <Text
          style={{ color: colors.text, fontSize: 13, fontWeight: "600" }}
        >{`${count()}/${todos().length}`}</Text>
        <Text style={{ flex: 1, numberOfLines: 1, color: colors.muted, fontSize: 13 }}>
          {label()}
        </Text>
        <View style={{ width: 54 }}>
          <Progress value={progress()} {...progressLook(progress, { height: 4 })} />
        </View>
        <Icon name={open() ? "chevron-down" : "chevron-up"} size={16} tint={colors.muted} />
      </Press>
      <If when={open()}>
        <Scroll
          style={{ maxHeight: Math.min(196, windowSize().height * 0.3) }}
          contentStyle={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}
        >
          <Each of={todos()} key={(t) => t.id}>
            {(item) => (
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Icon
                  name={done(item().status) ? "check" : current(item().status) ? "radio" : "clock"}
                  size={16}
                  tint={colors.muted}
                />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: current(item().status) ? "600" : "400",
                    color: done(item().status) ? colors.faint : colors.text,
                    textDecorationLine: done(item().status) ? "line-through" : "none",
                  }}
                >
                  {item().title}
                </Text>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}

export function ComposerDock(props: {
  store: DshStore;
  onOpenPage: (cmd: string) => void;
  embedded?: string;
}) {
  const { store } = props;
  const chat = store.conversation ?? store.transcript;
  const zh = () => store.settings().lang === "zh-CN";
  const permission = computed(() => {
    const id = store.activeSessionId() ? chat().permission : store.settings().defaultPermission;
    return store.choiceName("permission", id);
  });
  const efforts = computed(() => store.currentModel()?.efforts ?? []);
  const showEffort = () => chat().backend === "dsh" && efforts().length > 0;
  const effortWidth = signal(0);
  const effort = computed(() => {
    const value = store.activeSessionId() ? chat().effort : store.settings().defaultEffort;
    return value && efforts().includes(value)
      ? store.choiceName("effort", value)
      : zh()
        ? "默认"
        : "Default";
  });
  const enabled = () => !props.embedded && store.engineReady() && chat().backend === "dsh";
  const actions = computed(() =>
    enabled() ? getActiveAppPlugins(store, "app.composer.end").filter((p) => p.composerEnd) : [],
  );
  const docks = computed(() =>
    enabled() ? getActiveAppPlugins(store, "app.composer.dock").filter((p) => p.composerDock) : [],
  );
  const stats = () => chat().metrics?.sessionStats;
  const timeline = () => chat().timeline;
  const working = () =>
    timeline().tasks.find((t) => t.status === "active" || t.status === "in_progress")?.title;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <If when={!props.embedded}>
            <Slot name="conversation.input.left" store={store} />
            <Slot
              name="conversation.input.permission"
              store={store}
              owner={{ label: permission(), open: () => store.overlay.set("permission") }}
            >
              <PermissionTrigger
                testID="chat-permission"
                label={permission()}
                onPress={() => store.overlay.set("permission")}
              />
            </Slot>
          </If>
          <If when={platform.desktop || showEffort()}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                maxWidth: "100%",
                flexShrink: 1,
                gap: 6,
                // Wrap only when the effort control and a readable model name no longer fit.
                ...(platform.desktop && !props.embedded
                  ? { flexBasis: showEffort() ? 96 + 6 + effortWidth() : 54, flexGrow: 1 }
                  : {}),
              }}
            >
              <If when={platform.desktop}>
                <ModelSelector store={store} dock />
              </If>
              <If when={showEffort()}>
                <View
                  style={{ flexShrink: 0, maxWidth: "100%" }}
                  onLayout={({ bounds }) => effortWidth.set(bounds.size.width)}
                >
                  <DockChoice
                    testID={props.embedded ? props.embedded + "-effort" : "chat-effort"}
                    accessibilityLabel={zh() ? "选择思考强度" : "Choose reasoning effort"}
                    label={(zh() ? "思考 · " : "Effort · ") + effort()}
                    onPress={() => store.overlay.set("effort")}
                  />
                </View>
              </If>
            </View>
          </If>
          <If when={!props.embedded && !!stats()?.steps && (store.settings().transcriptView !== "compact" || store.verboseTranscript())}>
            <SessionActivity stats={stats()!} zh={zh()} sessionId={chat().sessionId} />
          </If>
          <If when={!props.embedded && chat().planMode}>
            <Press
              disabled={store.syncing() || !!store.syncError()}
              onPress={() => store.executeSlashCommand("/plan off")}
              style={{ ...dockSurface(), ...row, height: 34, gap: 6 }}
            >
              <Icon name="lists" size={16} tint={colors.text} />
              <Text style={{ fontSize: 13, color: colors.text }}>
                {zh() ? "规划模式" : "Plan mode"}
              </Text>
              <Icon name="close" size={14} tint={colors.muted} />
            </Press>
          </If>
        </View>
        <If when={enabled()}>
          <Slot name="conversation.input.right" store={store} />
        </If>
        <Each of={actions()} key={(p) => p.meta.id}>
          {(plugin) => {
            const Action = plugin().composerEnd!;
            return <Action store={store} Trigger={DockChoice} />;
          }}
        </Each>
      </View>
      <If when={enabled()}>
        <Slot name="conversation.input.dock" store={store} />
        <Slot name="conversation.composer.dock" store={store} />
        <Slot name="conversation.input.overlay" store={store} />
      </If>
      <Each of={docks()} key={(p) => p.meta.id}>
        {(plugin) => {
          const Dock = plugin().composerDock!;
          return <Dock store={store} />;
        }}
      </Each>
      <Slot name="conversation.input.plan" store={store} owner={{ goal: chat().goal }}>
        <If when={!props.embedded && chat().goal.active && !!chat().goal.objective}>
          <Press style={{ ...dockSurface(12), ...row }} onPress={() => props.onOpenPage("todo")}>
            <Icon name={chat().goal.paused ? "pause" : "flag"} size={18} tint={colors.muted} />
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors.text }}>
              {chat().goal.objective}
            </Text>
            <Icon name="chevron" size={16} tint={colors.muted} />
          </Press>
        </If>
      </Slot>
      <If when={enabled() && chat().planMode}>
        <Slot name="conversation.plan-review.actions" store={store} owner={{ goal: chat().goal }} />
      </If>
      <If when={!props.embedded && timeline().tasks.length > 0}>
        <Press style={{ ...dockSurface(12), ...row }} onPress={() => props.onOpenPage("timeline")}>
          <Icon name={timeline().paused ? "pause" : "tree"} size={18} tint={colors.muted} />
          <Text style={{ fontSize: 13, color: colors.text, fontWeight: "600" }}>
            {zh() ? "时间线" : "Timeline"}
          </Text>
          <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: colors.muted }}>
            {working() || timeline().planTitle}
          </Text>
          <Text
            style={{ fontSize: 12, color: colors.muted }}
          >{`${Math.floor(timeline().progressPercent)}%`}</Text>
          <Icon name="chevron" size={16} tint={colors.muted} />
        </Press>
      </If>
      <If when={!props.embedded && chat().todos.length > 0}>
        <TodoStrip store={store} />
      </If>
    </View>
  );
}
