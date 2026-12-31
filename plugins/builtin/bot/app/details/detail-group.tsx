// DS Bot e818174f1 group-settings.js and details-drawer.js: native NSH controls.
import { signal, Text, View } from "nsh";
import { Button as NativeButton } from "nsh/base";
import { Button, colors } from "../../../../../client/components/gallery-ui";
import { Note } from "../../../../../client/app/pages/layout";
import { Tool } from "../../../../../client/app/features/sessions/controls";
import { Check, PickOne } from "../selectors/choices";
import type { ChatProps } from "../contracts";
import { Avatar } from "../avatar/avatar";
import { drawerCopy } from "./detail-copy";
import { memberWork } from "./detail-member";
import { MemberTask } from "./task-board";

type GroupProps = {
  chat: ChatProps;
  disabled: boolean;
  run: (action: () => Promise<unknown>) => void;
};
const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const ROOM_MODES = [
  ["admin", "Admin leads", "The admin answers plain messages."],
  ["everyone", "Everyone", "Every member answers in turn, admin first."],
];
const adminOf = (chat: ChatProps) => chat.team.bots.find((bot) => bot.id === chat.target.admin);
const shownMode = (chat: ChatProps) =>
  adminOf(chat) ? (chat.target.mode ?? "everyone") : "everyone";
export function roomSubtitle(chat: ChatProps) {
  const t = drawerCopy(chat.t),
    admin = adminOf(chat);
  return [
    t("{count} members", { count: chat.target.members?.length ?? 0 }),
    admin ? t("Admin {name}", { name: admin.name }) : t("No admin"),
  ].join(" · ");
}

export function GroupMode(
  p: Omit<GroupProps, "run"> & {
    settings: boolean;
    save: (mode: string) => Promise<void | boolean>;
  },
) {
  const { t } = p.chat,
    copy = drawerCopy(t);
  const current = () => ROOM_MODES.find(([id]) => id === shownMode(p.chat)) ?? ROOM_MODES[1];
  return (
    <View style={{ gap: 6 }}>
      <Note text={t("谁来回答", "Who answers")} />
      <If when={p.settings} else={<Text style={{ color: colors.text }}>{copy(current()[1])}</Text>}>
        <PickOne
          id="bot-mode"
          t={t}
          label={t("谁来回答", "Who answers")}
          value={current()[0]}
          disabled={p.disabled}
          items={ROOM_MODES.map(([value, label, hint]) => ({
            value,
            title: copy(label),
            disabled: value === "admin" && !adminOf(p.chat),
            hint: copy(value === "admin" && !adminOf(p.chat) ? "Choose an admin first" : hint),
          }))}
          pick={p.save}
        />
        <Note
          text={copy(current()[2]) + " " + copy("Use @Name in your message to choose who answers.")}
        />
      </If>
    </View>
  );
}

// Creation stays with the group_todo Bot tool. The drawer only checks or removes.
export function GroupTodos(p: GroupProps) {
  const copy = drawerCopy(p.chat.t);
  const room = (): ChatProps["target"] & {
    todos?: { id: string; text: string; done?: boolean; createdAt?: number }[];
  } => p.chat.target;
  const todos = () =>
    [...(room().todos ?? [])].sort(
      (a, b) =>
        Number(a.done === true) - Number(b.done === true) ||
        (a.createdAt ?? 0) - (b.createdAt ?? 0),
    );
  const open = () => todos().filter((item) => item.done !== true).length;
  function change(
    patch: { id: string; done: boolean } | { id: string; action: "remove" } | { action: "clear" },
  ) {
    p.run(() => p.chat.api.call("room-todo", { roomId: p.chat.target.id, ...patch }));
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={row}>
        <View style={{ flex: 1 }}>
          <Note
            text={
              copy("Shared to-do") +
              (open() > 0 ? " · " + copy("{count} open", { count: open() }) : "")
            }
          />
        </View>
        <If when={todos().length > open()}>
          <Button
            variant="ghost"
            disabled={p.disabled}
            label={copy("Clear completed")}
            onPress={() => change({ action: "clear" })}
          />
        </If>
      </View>
      <If when={!todos().length}>
        <Note text={copy("No shared to-dos yet. Ask a Bot in this group to add one.")} />
      </If>
      <Each of={todos()} key={(item) => item.id}>
        {(item) => (
          <View style={row}>
            <View style={{ flex: 1 }}>
              <Check
                id={"bot-todo-" + item().id}
                label={item().text}
                checked={item().done === true}
                disabled={p.disabled}
                change={() => change({ id: item().id, done: item().done !== true })}
              />
            </View>
            <If when={!p.disabled}>
              <Tool
                name="close"
                label={p.chat.t("删除", "Delete") + " · " + item().text}
                onPress={() => change({ id: item().id, action: "remove" })}
              />
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

export function GroupMembers(p: GroupProps & { settings: boolean }) {
  const { t, api } = p.chat,
    copy = drawerCopy(t);
  const adding = signal(false);
  const room = () => p.chat.target;
  const admin = () => adminOf(p.chat);
  const outside = () => p.chat.team.bots.filter((bot) => !room().members?.includes(bot.id));
  const members = () => {
    const roster = new Map(p.chat.team.bots.map((bot) => [bot.id, bot]));
    return memberWork(room(), p.chat.team.work, p.chat.team.computerLive).flatMap((entry) => {
      const member = roster.get(entry.id);
      return member ? [{ ...entry, member }] : [];
    });
  };
  function update(patch: Parameters<typeof api.update>[1]) {
    p.run(() => api.update(room(), patch));
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={row}>
        <View style={{ flex: 1 }}>
          <Note text={copy("Members · {count}", { count: members().length })} />
        </View>
        <If when={!p.settings && members().some((entry) => entry.here)}>
          <Button
            variant="ghost"
            testID="bot-stop-room"
            label={copy("Stop all")}
            disabled={p.disabled}
            onPress={() => p.run(() => api.call("stop-room-work", { roomId: room().id }))}
          />
        </If>
      </View>
      <Each of={members()} key={(entry) => entry.id}>
        {(entry) => (
          <View style={row}>
            <NativeButton
              accessibilityLabel={entry().member.name}
              style={{ ...row, flex: 1, minHeight: 40 }}
              onPress={() => p.chat.openCopy(entry().id)}
            >
              <Avatar
                target={{ ...entry().member, kind: "bot" }}
                size={p.settings ? 26 : 32}
                team={p.chat.team}
                state={p.settings ? "idle" : entry().state === "ask" ? "alert" : entry().state}
              />
              <View style={{ flex: 1, gap: 2 }}>
                <View style={row}>
                  <Text style={{ color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
                    {entry().member.name}
                  </Text>
                  <If when={room().admin === entry().id}>
                    <Note text={t("管理员", "Admin")} />
                  </If>
                </View>
                <If when={!p.settings && entry().state === "idle"}>
                  <MemberTask chat={p.chat} bot={entry().member} />
                </If>
                <If when={!p.settings && entry().state !== "idle"}>
                  <Note
                    text={
                      entry().state === "ask"
                        ? copy("Waiting for approval")
                        : entry().doing?.tool || t("工作中", "Working")
                    }
                  />
                </If>
              </View>
            </NativeButton>
            <If when={p.settings}>
              <Button
                variant="ghost"
                testID={"bot-admin-" + entry().id}
                label={room().admin === entry().id ? copy("Unset") : copy("Make admin")}
                disabled={p.disabled}
                onPress={() => update({ admin: room().admin === entry().id ? null : entry().id })}
              />
              <If when={members().length > 2 && !p.disabled}>
                <Tool
                  name="close"
                  label={copy("Remove from group") + " · " + entry().member.name}
                  onPress={() => update({ remove: [entry().id] })}
                />
              </If>
            </If>
            <If when={!p.settings && entry().here}>
              <Button
                variant="ghost"
                testID={"bot-stop-member-" + entry().id}
                disabled={p.disabled}
                label={t("停止", "Stop")}
                onPress={() => p.run(() => api.stopMember(room().id, entry().id))}
              />
            </If>
          </View>
        )}
      </Each>
      <If when={p.settings}>
        <If when={adding() && !p.chat.readOnly}>
          <Each of={outside()} key={(bot) => bot.id}>
            {(bot) => (
              <NativeButton
                disabled={p.disabled}
                accessibilityLabel={copy("Add member") + " · " + bot().name}
                style={{ ...row, minHeight: 40 }}
                onPress={() => {
                  adding.set(false);
                  update({ add: [bot().id] });
                }}
              >
                <Avatar target={{ ...bot(), kind: "bot" }} team={p.chat.team} size={22} />
                <Text style={{ flex: 1, numberOfLines: 1, color: colors.text }}>{bot().name}</Text>
                <Note text={t("添加", "Add")} />
              </NativeButton>
            )}
          </Each>
          <Button variant="ghost" label={t("取消", "Cancel")} onPress={() => adding.set(false)} />
        </If>
        <If when={!adding() && !!outside().length}>
          <Button
            variant="ghost"
            icon="plus"
            label={copy("Add member")}
            disabled={p.disabled}
            onPress={() => adding.set(true)}
          />
        </If>
        <Note
          text={
            members().length < 2
              ? copy("Add a Bot first: a group chat needs at least two.")
              : admin()
                ? copy(
                    "As admin, {name} can assign work to members, change group settings, and post here.",
                    { name: admin()?.name },
                  )
                : copy(
                    "No admin yet. An admin can assign work to members, change group settings, and post here.",
                  )
          }
        />
      </If>
    </View>
  );
}
