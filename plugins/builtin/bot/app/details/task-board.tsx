// Adapted from DS Bot e818174f1 client/task-board.js and member-status.js (Apache-2.0).
// Copyright 2026 Fei2411 and the DS Bot contributors. NSH uses the Host room snapshot.
import { cleanup, computed, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import {
  alpha,
  buttonLabel,
  buttonLook,
  colors,
  inputLook,
} from "../../../../../client/components/gallery-ui";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import type { GroupTask, Member } from "../../shared/api";
import { clockLabel, t } from "../../notice/i18n";
import { Avatar } from "../avatar/avatar";
import type { ChatProps } from "../contracts";
import { withLocale } from "../conversation/conversation-text";
import { Elapsed } from "../conversation/reply-activity";
import { failureLabelWithStatus } from "../conversation/system-message";

const urgency = ["blocked", "review", "active"];
const statusKeys = new Map(
  Object.entries({
    active: "In progress",
    review: "Awaiting review",
    blocked: "Blocked",
    done: "Done",
    cancelled: "Cancelled",
  }),
);
const isOpen = (task: GroupTask) => urgency.includes(task.status);
const byStart = (a: GroupTask, b: GroupTask) => a.startedAt - b.startedAt;
const roomTasks = (chat: ChatProps) =>
  Object.values(chat.team.rooms?.find((room) => room.id === chat.target.id)?.tasks ?? {});
const locale = (chat: ChatProps) => (chat.t("zh", "en") === "zh" ? "zh" : "en");
const status = (chat: ChatProps, task: GroupTask) =>
  withLocale(locale(chat), () => t(statusKeys.get(task.status) ?? task.status));
const row = { flexDirection: "row", alignItems: "center", gap: 6 } as const;
const small = () => ({ fontSize: 12, lineHeight: 16, color: colors.muted });
const line = () => ({ ...small(), lineHeight: 17, marginTop: 2, color: alpha(colors.text, 0.7) });

function blockedLine(blocked: NonNullable<GroupTask["blocked"]>) {
  if (blocked.cause === "stopped") return t("Stopped by the user");
  if (blocked.cause === "restarted") return t("Not updated after a restart");
  return t("Its model call failed ({code})", {
    code: failureLabelWithStatus(blocked.code, blocked.status),
  });
}

// The idle member line gives priority to blocked work, not the last updated task.
// A note updates updatedAt but must not reset the work/blocked clock.
export function MemberTask(p: { chat: ChatProps; bot: Member }) {
  const tasks = computed(() =>
    roomTasks(p.chat)
      .filter((task) => task.botId === p.bot.id && isOpen(task))
      .sort((a, b) => urgency.indexOf(a.status) - urgency.indexOf(b.status) || byStart(a, b)),
  );
  const top = () => tasks()[0];
  const color = () => (top()?.status === "blocked" ? colors.warn : colors.muted);
  return (
    <If
      when={!!top()}
      else={
        <If when={!!p.bot.role}>
          <Text style={{ ...small(), numberOfLines: 1 }}>{p.bot.role}</Text>
        </If>
      }
    >
      <View style={{ ...row, gap: 0 }} testID={"bot-member-task-" + p.bot.id}>
        <Text
          style={{ ...small(), color: color(), flexShrink: 1, minWidth: 0, numberOfLines: 1 }}
        >{`${status(p.chat, top())} · ${top().goal}`}</Text>
        <If when={tasks().length > 1}>
          <Text
            style={{ ...small(), color: color(), marginLeft: 4 }}
          >{`+${tasks().length - 1}`}</Text>
        </If>
        <Elapsed
          dot
          memberColor={color()}
          since={
            top().status === "blocked" ? (top().blocked?.at ?? top().startedAt) : top().startedAt
          }
        />
      </View>
    </If>
  );
}

type BoardProps = { chat: ChatProps; disabled: boolean; refreshChat: () => void };
const accent = "#4d6bfe";
const actionStyle = { height: 28, paddingHorizontal: 12, borderRadius: 999, borderWidth: 0 };
const soft = () => ({ ...actionStyle, backgroundColor: alpha(colors.text, 0.06) });
const labelStyle = { fontSize: 12, fontWeight: "500" } as const;
function TaskRow(p: BoardProps & { task: GroupTask; open: boolean }) {
  const { api, target, scope } = p.chat;
  const roomId = target.id,
    id = p.task.id;
  const bot = () => p.chat.team.bots.find((bot) => bot.id === p.task.botId);
  const note = () => p.task.notes?.at(-1)?.text;
  const copy = (key: string, params?: Record<string, string>) =>
    withLocale(locale(p.chat), () => t(key, params));
  const writing = signal(false),
    focused = signal(false),
    text = signal(""),
    busy = signal(false),
    confirming = signal(false);
  modalEscape(
    () => writing() && focused(),
    () => writing.set(false),
    true,
  );
  let disposed = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });
  const current = () => !disposed && p.chat.scope === scope && p.chat.target.id === roomId;
  const disabled = () => p.disabled || p.chat.readOnly || busy() || !p.open || !isOpen(p.task);
  const sendDisabled = () => disabled() || !text().trim();
  async function change(action: "task-note" | "task-cancel") {
    if (!current() || disabled()) return;
    const line = text().trim();
    if (action === "task-note" && !line) return;
    busy.set(true);
    try {
      // The Host stores the note AND mentions the owner in the room. No second send.
      await api.call(action, action === "task-note" ? { roomId, id, text: line } : { roomId, id });
      if (!current()) return;
      if (action === "task-note") {
        text.set("");
        writing.set(false);
        p.refreshChat();
      }
      await p.chat.refresh();
    } catch (e) {
      if (current()) p.chat.report(e);
    } finally {
      if (current()) busy.set(false);
    }
  }
  function cancel() {
    if (!current() || disabled()) return;
    if (!confirming()) {
      confirming.set(true);
      timer = setTimeout(() => confirming.set(false), 3000);
      return;
    }
    clearTimeout(timer);
    confirming.set(false);
    void change("task-cancel");
  }
  const ink = () =>
    p.task.status === "blocked"
      ? colors.danger
      : p.task.status === "review"
        ? accent
        : p.task.status === "active"
          ? colors.up
          : colors.muted;
  return (
    <View
      testID={"bot-task-" + id}
      hoverStyle={{ backgroundColor: alpha(colors.text, 0.05) }}
      style={{ padding: 8, borderRadius: 12, opacity: busy() ? 0.6 : p.open ? 1 : 0.85 }}
    >
      <View style={row}>
        <If when={!!bot()}>
          <Avatar target={{ ...bot()!, kind: "bot" }} size={22} state={p.open ? "work" : "idle"} />
        </If>
        <Text
          style={{
            color: colors.text,
            fontSize: 14,
            lineHeight: 20,
            numberOfLines: 1,
            minWidth: 0,
            flexShrink: 1,
          }}
        >
          {bot()?.name ?? copy("a Bot")}
        </Text>
        <View
          style={{
            borderRadius: 999,
            paddingHorizontal: 6,
            backgroundColor: alpha(colors.text, 0.06),
          }}
        >
          <Text style={{ fontSize: 11, lineHeight: 16, color: ink() }}>
            {status(p.chat, p.task)}
          </Text>
        </View>
        <Text
          style={{
            ...small(),
            marginLeft: "auto",
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
          }}
        >
          {withLocale(locale(p.chat), () => clockLabel(p.task.startedAt))}
        </Text>
      </View>
      <Text style={{ color: colors.text, fontSize: 13, lineHeight: 18, marginTop: 2 }}>
        {p.task.goal}
      </Text>
      <If when={p.open && !!p.task.progress}>
        <Text style={line()}>{p.task.progress}</Text>
      </If>
      <If when={p.task.status === "blocked" && !!p.task.blocked}>
        <Text style={{ ...line(), color: colors.muted }}>
          {withLocale(locale(p.chat), () => blockedLine(p.task.blocked!))}
        </Text>
      </If>
      <If when={!p.open && !!p.task.result}>
        <Text style={line()}>{p.task.result}</Text>
      </If>
      <If when={!p.open && !!p.task.reason}>
        <Text style={{ ...line(), color: colors.muted }}>{p.task.reason}</Text>
      </If>
      <If when={!!note()}>
        <View
          style={{ marginTop: 4, paddingLeft: 6, borderLeftWidth: 2, borderColor: colors.border }}
        >
          <Text style={small()}>{copy("Note: {text}", { text: note()! })}</Text>
        </View>
      </If>
      <If when={p.open}>
        <View style={{ ...row, marginTop: 6, flexWrap: "wrap" }}>
          <Button
            testID={"bot-task-note-" + id}
            disabled={disabled()}
            accessibilityLabel={copy("Add a note")}
            accessibilityState={{ expanded: writing() }}
            {...buttonLook("secondary", { disabled, style: soft })}
            onPress={() => writing.update((v) => !v)}
          >
            <Text style={{ ...buttonLabel("secondary"), ...labelStyle }}>{copy("Add a note")}</Text>
          </Button>
          <Button
            testID={"bot-task-cancel-" + id}
            disabled={disabled()}
            accessibilityLabel={copy(confirming() ? "Click again to cancel" : "Cancel task")}
            {...buttonLook("secondary", { disabled, style: soft })}
            onPress={cancel}
          >
            <Text style={{ ...buttonLabel(confirming() ? "danger" : "secondary"), ...labelStyle }}>
              {copy(confirming() ? "Cancel task" : "Cancel")}
            </Text>
          </Button>
        </View>
        <If when={writing()}>
          <View style={{ ...row, marginTop: 6 }}>
            <Input
              testID={"bot-task-input-" + id}
              value={text()}
              placeholder={copy("What should change?")}
              accessibilityLabel={copy("What should change?")}
              disabled={disabled()}
              onChange={(e) => text.set(e.value)}
              onSubmit={() => change("task-note")}
              onFocus={() => focused.set(true)}
              onBlur={() => focused.set(false)}
              {...inputLook({ style: { flex: 1, minWidth: 0, height: 28, fontSize: 13 } })}
            />
            <Button
              testID={"bot-task-send-" + id}
              disabled={sendDisabled()}
              accessibilityLabel={copy("Send")}
              {...buttonLook("primary", {
                disabled: sendDisabled,
                style: { ...actionStyle, backgroundColor: accent },
              })}
              onPress={() => change("task-note")}
            >
              <Text style={{ ...labelStyle, color: "#fff" }}>{copy("Send")}</Text>
            </Button>
          </View>
        </If>
      </If>
    </View>
  );
}

export function TaskBoard(p: BoardProps) {
  const historyOpen = signal(false);
  const all = computed(() => roomTasks(p.chat).sort(byStart));
  const open = computed(() => all().filter(isOpen));
  const past = computed(() =>
    all()
      .filter((task) => !isOpen(task))
      .reverse(),
  );
  const historyLabel = () =>
    withLocale(locale(p.chat), () =>
      historyOpen() ? t("Hide history") : t("History ({count})", { count: past().length }),
    );
  const list = { gap: 2, marginHorizontal: -8 };
  return (
    <View testID="bot-task-board" style={{ marginTop: 16 }}>
      <View style={{ ...row, gap: 8, justifyContent: "space-between", marginBottom: 6 }}>
        <Text style={small()}>{withLocale(locale(p.chat), () => t("Task board"))}</Text>
        <If when={!!open().length}>
          <Text testID="bot-task-count" style={small()}>
            {String(open().length)}
          </Text>
        </If>
      </View>
      <View style={list}>
        <If when={!open().length}>
          <Text style={{ ...small(), paddingVertical: 4, paddingHorizontal: 8 }}>
            {withLocale(locale(p.chat), () => t("No task is running in this group."))}
          </Text>
        </If>
        <Each of={open()} key={(task) => task.id}>
          {(task) => (
            <TaskRow
              chat={p.chat}
              disabled={p.disabled}
              refreshChat={p.refreshChat}
              task={task()}
              open
            />
          )}
        </Each>
      </View>
      <If when={!!past().length}>
        <Button
          testID="bot-task-history"
          accessibilityLabel={historyLabel()}
          accessibilityState={{ expanded: historyOpen() }}
          onPress={() => historyOpen.update((v) => !v)}
          {...buttonLook("ghost", {
            style: { alignSelf: "flex-start", height: 20, paddingHorizontal: 0, borderWidth: 0 },
          })}
        >
          <Text style={small()}>{historyLabel()}</Text>
        </Button>
      </If>
      <If when={historyOpen()}>
        <View style={list}>
          <Each of={past()} key={(task) => task.id}>
            {(task) => (
              <TaskRow
                chat={p.chat}
                disabled={p.disabled}
                refreshChat={p.refreshChat}
                task={task()}
                open={false}
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
