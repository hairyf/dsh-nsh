import { ChatLayout } from "./layout";
import { viewport as windowSize } from "../../../components/native/zoom";
import { computed, linkedSignal, Scroll, signal, Text, View } from "nsh";
import { Button, Popover } from "nsh/base";
import {
  colors,
  Icon,
  menuItemLabel,
  menuItemLook,
  Press,
} from "../../../components/gallery-ui/index";
import { popoverLook } from "../../../components/gallery-ui/look/overlay";
import type { DshStore } from "../../../shared/app-store";
import type { ComposerStatus } from "../../../inject/app-types";
import { getActiveAppPlugins } from "../../../inject/app";
import { Slot } from "../../../inject/slots";
import { modelMenuControls, type ModelMenuPane } from "../../ui/model-menu";
import { DraftChoice, DraftChoices } from "./message-empty";
import { SessionActivity } from "./session-activity";
import { ModelSelector } from "../../shell/chrome";
import {
  DockChoice,
  dockRow as row,
  dockSurface,
  PermissionTrigger,
} from "../../ui/conversation-trigger";
export { dockSurface } from "../../ui/conversation-trigger";

type StatusItem = ComposerStatus & { id: string };

function StatusRow(props: {
  store: DshStore;
  openPanel: (id: string) => void;
  plugins: () => boolean;
}) {
  const { store } = props;
  const chat = store.conversation ?? store.transcript;
  const zh = () => store.settings().lang === "zh-CN";
  const width = signal(0);
  const open = linkedSignal((): "todos" | "more" | null => {
    store.activeSessionId();
    store.deviceScope();
    return null;
  });
  const todos = () => chat().todos;
  const done = (status: string) => status === "completed" || status === "done";
  const current = (status: string) => status === "in_progress" || status === "active";
  const todoLabel = () => {
    const item = todos().find((t) => current(t.status)) ?? todos().find((t) => !done(t.status));
    if (!item) return zh() ? "全部完成" : "All done";
    const running = current(item.status) && chat().running;
    return (running ? (zh() ? "正在：" : "Now: ") : zh() ? "下一步：" : "Next: ") + item.title;
  };
  const items = computed(() => {
    const list: StatusItem[] = [];
    const goal = chat().goal;
    if (goal.active && goal.objective)
      list.push({
        id: "goal",
        icon: goal.paused ? "pause" : "flag",
        label: goal.objective,
        onPress: () => props.openPanel("progress"),
      });
    if (props.plugins()) {
      for (const plugin of getActiveAppPlugins(store, "app.composer.status")) {
        const status = plugin.composerStatus?.(store, props.openPanel);
        if (status) list.push({ ...status, id: "plugin-" + plugin.meta.id });
      }
    }
    return list;
  });
  const hasTodos = () => todos().length > 0;
  // Reserve room for counts and the overflow trigger before allocating flexible labels.
  const visibleCount = () => {
    const room = width() - (hasTodos() ? 72 : 0);
    if (items().length * 94 <= room) return items().length;
    return Math.max(1, Math.floor((room - 56) / 94));
  };
  const more = () => items().slice(visibleCount());
  const compact = () =>
    width() < 140 * (Math.min(visibleCount(), items().length) + Number(hasTodos()));
  const pill = () => ({
    ...dockSurface(16),
    ...row,
    height: 32,
    gap: 6,
    minWidth: 0,
    maxWidth: 256,
    flexShrink: 1,
  });
  const label = () => ({ fontSize: 13, color: colors.text, numberOfLines: 1, flexShrink: 1 });
  const value = () => ({ fontSize: 12, color: colors.muted, numberOfLines: 1 });
  const popup = () =>
    popoverLook({ compact: true, width: Math.min(280, width() || 280, windowSize().width - 24) });
  return (
    <If when={items().length || hasTodos()}>
      <View
        testID="composer-status-row"
        onLayout={({ bounds }) => width.set(bounds.size.width)}
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 6 }}
      >
        <Each of={items().slice(0, visibleCount())} key={(item) => item.id}>
          {(item) => (
            <Button
              testID={"composer-status-" + item().id}
              style={pill()}
              hoverStyle={{ backgroundColor: colors.raised }}
              accessibilityLabel={[item().label, item().value].filter(Boolean).join(" ")}
              onPress={() => item().onPress()}
            >
              <Icon name={item().icon} size={16} tint={colors.muted} />
              <If when={!compact() || !item().value}>
                <Text style={label()}>{item().label}</Text>
              </If>
              <If when={item().value}>
                <Text style={value()}>{item().value}</Text>
              </If>
            </Button>
          )}
        </Each>
        <If when={hasTodos()}>
          <Popover
            open={open() === "todos"}
            onOpenChange={(e) => open.set(e.open ? "todos" : null)}
            placement="top"
            align={items().length ? "end" : "start"}
            offset={6}
            margin={12}
            popupStyle={popup()}
            trigger={
              <View
                testID="composer-status-todos"
                accessibilityLabel={todoLabel()}
                style={pill()}
                hoverStyle={{ backgroundColor: colors.raised }}
              >
                <Icon
                  name={todos().every((t) => done(t.status)) ? "check" : "checkbox"}
                  size={16}
                  tint={colors.muted}
                />
                <If when={!compact()}>
                  <Text style={label()}>{todoLabel()}</Text>
                </If>
                <Text style={value()}>
                  {todos().filter((t) => done(t.status)).length + "/" + todos().length}
                </Text>
              </View>
            }
          >
            <Scroll
              style={{ maxHeight: Math.min(196, windowSize().height * 0.3) }}
              contentStyle={{ gap: 8 }}
            >
              <Each of={todos()} key={(t) => t.id}>
                {(item) => (
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Icon
                      name={
                        done(item().status) ? "check" : current(item().status) ? "radio" : "clock"
                      }
                      size={16}
                      tint={colors.muted}
                    />
                    <Text
                      style={{
                        flex: 1,
                        fontSize: 13,
                        lineHeight: 18,
                        fontWeight: current(item().status) ? "600" : "400",
                        color: done(item().status) ? colors.muted : colors.text,
                        textDecorationLine: done(item().status) ? "line-through" : "none",
                      }}
                    >
                      {item().title}
                    </Text>
                  </View>
                )}
              </Each>
            </Scroll>
          </Popover>
        </If>
        <If when={more().length}>
          <Popover
            open={open() === "more"}
            onOpenChange={(e) => open.set(e.open ? "more" : null)}
            placement="top"
            align="end"
            offset={6}
            margin={12}
            popupStyle={popup()}
            trigger={
              <View
                testID="composer-status-more"
                accessibilityLabel={zh() ? "更多状态" : "More status items"}
                style={pill()}
                hoverStyle={{ backgroundColor: colors.raised }}
              >
                <Text style={value()}>{"+" + more().length}</Text>
              </View>
            }
          >
            <Scroll style={{ maxHeight: windowSize().height * 0.5 }}>
              <Each of={more()} key={(item) => item.id}>
                {(item) => (
                  <Button
                    {...menuItemLook()}
                    onPress={() => {
                      open.set(null);
                      item().onPress();
                    }}
                  >
                    <Icon name={item().icon} size={16} tint={colors.muted} />
                    <Text style={menuItemLabel()}>{item().label}</Text>
                    <Text style={value()}>{item().value}</Text>
                  </Button>
                )}
              </Each>
            </Scroll>
          </Popover>
        </If>
      </View>
    </If>
  );
}

export function ComposerStats(props: { store: DshStore }) {
  const { store } = props;
  const chat = store.conversation ?? store.transcript;
  const stats = () => chat().metrics?.sessionStats;
  return (
    <If when={!!stats()?.steps && (store.settings().transcriptView !== "compact" || store.verboseTranscript())}>
      <SessionActivity stats={stats()!} zh={store.settings().lang === "zh-CN"} sessionId={chat().sessionId} />
    </If>
  );
}

function ModelSettingRow(p: { testID: string; label: string; value: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Button testID={p.testID} onPress={p.onPress} disabled={p.disabled} {...menuItemLook({ style: { height: 36 } })}>
      <Text style={menuItemLabel()}>{p.label}</Text>
      <Text style={{ numberOfLines: 1, flexShrink: 1, color: colors.muted, fontSize: 13 }}>{p.value}</Text>
      <Icon name="chevron" size={12} tint={colors.muted} />
    </Button>
  );
}

export function ModelSettings(p: { store: DshStore; available?: number }) {
  const { store } = p;
  const chat = store.conversation ?? store.transcript;
  const zh = () => store.settings().lang === "zh-CN";
  const model = () => store.currentModel()?.label || (store.activeSessionId() ? chat().model : store.settings().defaultModel) || (zh() ? "模型" : "Model");
  const efforts = () => store.currentModel()?.efforts ?? [];
  const showEffort = () => chat().backend === "dsh" && efforts().length > 0;
  const effort = () => {
    const value = store.activeSessionId() ? chat().effort : store.settings().defaultEffort;
    return value && efforts().includes(value) ? store.choiceName("effort", value) : zh() ? "默认" : "Default";
  };
  const open = linkedSignal(() => {
    store.activeSessionId();
    store.deviceScope();
    return false;
  });
  const pane = linkedSignal((): ModelMenuPane | null => {
    open();
    return null;
  });
  const dismiss = () => {
    open.set(false);
    pane.set(null);
  };
  const controls = modelMenuControls(store, dismiss, pane.set);
  const choose = (kind: "model" | "effort") => {
    dismiss();
    store.overlay.set(kind);
  };
  const title = () => zh() ? "选择模型" : "Choose model";
  const compact = () => (p.available ?? 360) < 96;
  return (
    <Slot
      name="conversation.input.model"
      store={store}
      owner={{ label: model(), open: () => open.set(true), locked: controls().locked }}
    >
      <Popover
        open={open()}
        onOpenChange={(event) => event.open ? open.set(true) : dismiss()}
        placement="top"
        offset={6}
        align="end"
        popupStyle={{ ...popoverLook({ width: Math.min(240, windowSize().width - 24) }), padding: 6, gap: 2 }}
        trigger={
          <View testID="chat-model" accessibilityLabel={title()} hoverStyle={{ backgroundColor: colors.raised }}
            style={{ flexDirection: "row", alignItems: "center", height: 28, paddingLeft: 8, paddingRight: 4, gap: 4, maxWidth: Math.min(360, Math.max(48, p.available ?? 360)), borderRadius: 6 }}>
            <If when={!compact()}>
              <Slot name="conversation.input.model.label" store={store} owner={{ model: store.currentModel(), label: model() }}>
                <Text style={{ maxWidth: 160, numberOfLines: 1, flexShrink: 1, color: colors.text, fontSize: 13 }}>{model()}</Text>
              </Slot>
            </If>
            <Slot name="conversation.input.model.teamIcon" store={store} owner={{ size: compact() ? 16 : 14, model: store.currentModel() }}>
              <If when={compact()}><Icon name="components" size={16} tint={colors.muted} /></If>
            </Slot>
            <If when={showEffort() && !compact()}>
              <Text testID="chat-effort" style={{ numberOfLines: 1, color: colors.text, fontSize: 13 }}>{effort()}</Text>
            </If>
            <Icon name={open() ? "chevron-up" : "chevron-down"} size={12} tint={colors.faint} />
          </View>
        }
      >
        <If
          when={!!pane()}
          else={
            <>
              <ModelSettingRow
                testID="chat-model-options"
                label={zh() ? "模型" : "Model"}
                value={model()}
                onPress={() => choose("model")}
              />
              <Slot
                name="conversation.input.model.options"
                store={store}
                owner={controls()}
                include={(options) => (options.order ?? 0) < 0}
              />
              <If when={showEffort()}>
                <ModelSettingRow
                  testID="chat-effort-options"
                  label={zh() ? "思考强度" : "Reasoning effort"}
                  value={effort()}
                  onPress={() => choose("effort")}
                />
              </If>
              <Slot
                name="conversation.input.model.options"
                store={store}
                owner={controls()}
                include={(options) => (options.order ?? 0) >= 0}
              />
            </>
          }
        >
          <Button testID="chat-model-back" onPress={() => pane.set(null)} {...menuItemLook()}>
            <Icon name="back" size={16} tint={colors.muted} />
            <Text style={menuItemLabel()}>{pane()?.title}</Text>
          </Button>
          <Slot
            name="conversation.input.model.pane"
            store={store}
            entryKey={pane()?.key}
            owner={controls()}
          />
        </If>
      </Popover>
    </Slot>
  );
}

export function DesktopControls(p: { store: DshStore; width: number; trailing: number }) {
  const { store } = p;
  const chat = store.conversation ?? store.transcript;
  const permission = () => store.choiceName("permission", store.activeSessionId() ? chat().permission : store.settings().defaultPermission);
  const enabled = () => store.engineReady() && chat().backend === "dsh";
  const gap = () => p.width <= 560 ? 8 : 12;
  const compact = () => p.width <= 470;
  const leading = signal(0);
  const extra = signal(0);
  const available = () => p.width - 64 - gap() * 4 - p.trailing - leading() - extra();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: gap(), minHeight: 32, paddingLeft: 32 + gap() }}>
      <View onLayout={({ bounds }) => leading.set(bounds.size.width)} style={{ flexDirection: "row", alignItems: "center", gap: gap(), minHeight: 32 }}>
        <Slot name="conversation.input.permission" store={store} owner={{ label: permission(), open: () => store.overlay.set("permission") }}>
          <PermissionTrigger compact={compact()} inline testID="chat-permission" label={permission()} onPress={() => store.overlay.set("permission")} />
        </Slot>
        <Slot name="conversation.input.left" store={store} />
      </View>
      <View style={{ marginLeft: "auto", paddingRight: 32 + gap() + p.trailing, flexDirection: "row", alignItems: "center", minHeight: 32, gap: gap() }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: gap() }} onLayout={({ bounds }) => extra.set(bounds.size.width)}>
          <If when={enabled()}><Slot name="conversation.input.right" store={store} /></If>
        </View>
        <ModelSettings store={store} available={available()} />
      </View>
    </View>
  );
}

export function ComposerDock(props: {
  store: DshStore;
  onOpenPage: (cmd: string) => void;
  embedded?: string;
  separateControls?: boolean;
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
  const desktop = ChatLayout() === "desktop";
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
  const EndActions = () => (
    <Each of={actions()} key={(p) => p.meta.id}>
      {(plugin) => {
        const Action = plugin().composerEnd!;
        return <Action store={store} Trigger={props.separateControls ? DraftChoice : DockChoice} />;
      }}
    </Each>
  );
  const docks = computed(() =>
    enabled() ? getActiveAppPlugins(store, "app.composer.dock").filter((p) => p.composerDock) : [],
  );
  return (
    <View style={{ gap: 6 }}>
      <If when={props.separateControls}>
        <View
          testID="desktop-draft-bar"
          style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 4 }}
        >
          <If
            when={
              (!store.activeSessionId() || !!store.openingDraft?.()) && store.runtime().connected
            }
          >
            <DraftChoices store={store} />
          </If>
          <View style={{ marginLeft: "auto", maxWidth: "100%" }}><EndActions /></View>
        </View>
      </If>
      <If when={!props.separateControls}>
        <View
          style={{
            flexDirection: "row",
            alignItems: desktop ? "flex-start" : "flex-end",
            gap: 6,
          }}
        >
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
            <If when={desktop || showEffort()}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  maxWidth: "100%",
                  flexShrink: 1,
                  gap: 6,
                  // Wrap only when the effort control and a readable model name no longer fit.
                  ...(desktop && !props.embedded
                    ? { flexBasis: showEffort() ? 96 + 6 + effortWidth() : 54, flexGrow: 1 }
                    : {}),
                }}
              >
                <If when={desktop}>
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
            <If when={!props.embedded}>
              <ComposerStats store={store} />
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
          <EndActions />
        </View>
      </If>
      <If when={enabled()}>
        <Slot
          name="conversation.input.dock"
          store={store}
          owner={{ openPanel: props.onOpenPage }}
        />
        <If when={!props.separateControls}>
          <Slot name="conversation.composer.dock" store={store} />
        </If>
        <Slot name="conversation.input.overlay" store={store} />
      </If>
      <Each of={docks()} key={(p) => p.meta.id}>
        {(plugin) => {
          const Dock = plugin().composerDock!;
          return <Dock store={store} />;
        }}
      </Each>
      <If when={enabled() && chat().planMode}>
        <Slot name="conversation.plan-review.actions" store={store} owner={{ goal: chat().goal }} />
      </If>
      <If when={!props.embedded}>
        <StatusRow store={store} openPanel={props.onOpenPage} plugins={enabled} />
      </If>
    </View>
  );
}
