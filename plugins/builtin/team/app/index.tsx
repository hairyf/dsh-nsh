import { platform, signal, Text, View, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  backdrop,
  Button,
  colors,
  dialogCard,
  dialogText,
  dialogTitle,
  Icon,
  menuItemLabel,
  menuItemLook,
  Spinner,
  Toggle,
} from "../../../../client/components/gallery-ui";
import { Dialog } from "../../../../client/components/native/dialog";
import { Slot, type SlotComponent } from "../../../../client/inject/slots";
import type { TeamController } from "../shared/controller";

export const TeamBadge: SlotComponent = (p) => {
  const s = p.state as TeamController;
  return (
    <If when={s.available() && s.enabled()} else={p.children as JSX.Element}>
      <View testID="team-active" style={{ alignItems: "center", justifyContent: "center", paddingHorizontal: 2 }}>
        <Icon name="people" size={Number(p.size ?? 16)} tint={colors.accent} />
      </View>
    </If>
  );
};

export const TeamOption: SlotComponent = (p) => {
  const s = p.state as TeamController;
  const open = p.openPane as ((pane: { key: string; title: string }) => void) | undefined;
  if (!open) return null;
  return (
    <If when={s.available()}>
      <BaseButton
        testID="team-option"
        onPress={() => open({ key: "agent-team", title: s.title() })}
        {...menuItemLook({ style: { height: platform.desktop ? 36 : 46 } })}
      >
        <Text style={menuItemLabel()}>{s.title()}</Text>
        <If
          when={s.busy()}
          else={
            <Text style={dialogText()}>
              {!s.active() && s.draft() === null
                ? ""
                : s.enabled()
                  ? s.t("开启", "On")
                  : s.t("关闭", "Off")}
            </Text>
          }
        >
          <Spinner size={14} tint={colors.muted} />
        </If>
        <Icon name="chevron" size={12} tint={colors.muted} />
      </BaseButton>
    </If>
  );
};

export const TeamPane: SlotComponent = (p) => {
  const s = p.state as TeamController;
  const label = () => s.t("开启智能体团队协作", "Enable agent teamwork");
  const change = (value: boolean) => {
    void s.change(value);
    if (s.confirming()) (p.dismiss as () => void)();
  };
  return (
    <If when={s.available()}>
      <View style={{ padding: 8, gap: 10 }}>
        <View
          style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
          disabled={s.locked() || (!s.active() && s.draft() === null)}
        >
          <Text style={{ ...menuItemLabel(), flexShrink: 1 }}>{label()}</Text>
          <Toggle value={s.enabled()} label={label()} busy={s.busy()} onChange={change} />
        </View>
        <Text style={dialogText()}>
          {s.t(
            "通过共享任务板协调多个智能体的分工与进度，复杂任务表现更佳，token 开销也相应更高。",
            "Coordinate work and progress across agents with a shared task board for better results on complex tasks, with correspondingly higher token costs.",
          )}
        </Text>
        <If when={!!s.warning()}>
          <Text style={{ ...dialogText(), color: colors.warn }}>{s.warning()}</Text>
          <If when={!s.active() && s.draft() === null}>
            <Button
              label={s.t("重试", "Retry")}
              testID="team-retry"
              onPress={() => void s.load()}
            />
          </If>
        </If>
      </View>
    </If>
  );
};

export const TeamConfirmation: SlotComponent = (p) => {
  const s = p.state as TeamController;
  const title = () => s.t("确认关闭智能体团队协作？", "Disable agent teamwork?");
  const cancel = () => {
    if (!s.busy()) s.confirming.set(false);
  };
  return (
    <If when={s.confirming()}>
      <Dialog
        open
        animation="fade"
        accessibilityLabel={title()}
        backdropStyle={backdrop()}
        onOpenChange={(e) => {
          if (!e.open) cancel();
        }}
        style={dialogCard(410)}
      >
        <Text style={dialogTitle()}>{title()}</Text>
        <Text style={dialogText()}>
          {s.t(
            "对话过程中关闭智能体团队协作，将停止共享任务工具和团队协调指令。",
            "Disabling agent teamwork during a conversation stops the use of shared task tools and team coordination instructions.",
          )}
        </Text>
        <Text style={dialogText()}>
          {s.t(
            "关闭后可能影响缓存复用、增加后续 token 用量与开销，并影响当前任务的协作效果。",
            "Disabling it may affect cache reuse, increase subsequent token usage and costs, and affect collaboration on the current task.",
          )}
        </Text>
        <If when={!!s.warning()}>
          <Text style={{ ...dialogText(), color: colors.warn }}>{s.warning()}</Text>
        </If>
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button
            label={s.t("取消", "Cancel")}
            variant="secondary"
            disabled={s.busy()}
            onPress={cancel}
          />
          <Button
            testID="team-confirm"
            label={s.t("确认关闭", "Disable")}
            busy={s.busy()}
            onPress={() => void s.change(false, true)}
          />
        </View>
      </Dialog>
    </If>
  );
};

export const TeamBoard: SlotComponent = (p) => {
  const s = p.state as TeamController;
  const expanded = signal(false);
  return (
    <If when={s.enabled() && (s.tasks().length > 0 || !!s.live().failure)}>
      <View>
        <BaseButton
          testID="team-board"
          expanded={expanded()}
          onPress={() => expanded.update((value) => !value)}
          {...menuItemLook()}
        >
          <Text style={menuItemLabel()}>{s.t("共享任务", "Shared tasks")}</Text>
          <Text style={dialogText()}>{s.tasks().length}</Text>
          <Icon name={expanded() ? "chevron-down" : "chevron"} size={14} tint={colors.muted} />
        </BaseButton>
        <Each of={s.tasks()} key={(task) => task.id}>
          {(task) => {
            const open = signal(false);
            return (
              <If when={expanded() || task().status === "in_progress"}>
                <BaseButton
                  testID={"team-task-" + task().id}
                  expanded={open()}
                  onPress={() => open.update((value) => !value)}
                  {...menuItemLook()}
                >
                  <Icon
                    name={
                      task().status === "completed"
                        ? "check"
                        : task().status === "in_progress"
                          ? "radio"
                          : "clock"
                    }
                    size={14}
                    tint={task().status === "in_progress" ? colors.accent : colors.muted}
                  />
                  <Text style={{ ...menuItemLabel(), flexShrink: 1 }}>{task().title}</Text>
                  <Text style={dialogText()}>{s.status(task())}</Text>
                </BaseButton>
                <If when={open()}>
                  <Slot
                    name="conversation.session.panel.activity.item.content"
                    entryKey="shared-tasks"
                    store={s.store}
                    owner={{ itemId: task().id }}
                  />
                </If>
              </If>
            );
          }}
        </Each>
        <If when={!!s.live().failure}>
          <Text style={{ ...dialogText(), color: colors.warn }}>
            {s.t("任务记录无效：", "Invalid persisted task record: ") + s.live().failure}
          </Text>
        </If>
      </View>
    </If>
  );
};

export const TeamTaskDetails: SlotComponent = (p) => {
  const s = p.state as TeamController;
  const task = () => s.tasks().find((task) => task.id === p.itemId);
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 6, gap: 4 }}>
      <If when={!!task()?.description}>
        <Text style={dialogText()}>{task()?.description}</Text>
      </If>
      <Text style={dialogText()}>
        {s.t("负责人：", "Owner: ") + (task()?.assignee || s.t("未分配", "Unowned"))}
      </Text>
      <If when={!!task()?.conflictWarning}>
        <Text style={{ ...dialogText(), color: colors.warn }}>{task()?.conflictWarning}</Text>
      </If>
    </View>
  );
};

export const TeamCommand: SlotComponent = (p) => {
  const s = p.state as TeamController;
  const command = p.command as { done: boolean; text: string };
  const expanded = signal(false);
  const [summary, ...body] = command.text.split("\n");
  return (
    <View>
      <BaseButton
        disabled={!body.length}
        onPress={() => expanded.update((value) => !value)}
        {...menuItemLook()}
      >
        <Icon name="people" size={14} tint={colors.muted} />
        <Text style={menuItemLabel()}>{s.title()}</Text>
        <Text style={dialogText()}>{command.done ? summary : s.t("执行中", "Running")}</Text>
      </BaseButton>
      <If when={expanded()}>
        <Text style={dialogText()}>{body.join("\n")}</Text>
      </If>
    </View>
  );
};
