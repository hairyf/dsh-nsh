// DS-Bot e818174f1, Apache-2.0: client/context-menu.js and sidebar.js SectionBlock.
import { Clipboard, computed, signal, Text, View, type JSX } from "nsh";
import { Button, ContextMenu, Input, MenuItem, Submenu } from "nsh/base";
import {
  alpha,
  colors,
  isDark,
  menuItemLabel,
  menuItemLook,
  menuPopup,
  menuSeparator,
  SubmenuBack,
  SubmenuRow,
  Tip,
} from "../../../../../client/components/gallery-ui";
import { keyOf, type Target } from "../../shared/api";
import { ZH } from "../../notice/shared/zh.js";
import { Avatar, SidebarIcon } from "../avatar/avatar";
import { inks, type symbols } from "../avatar/avatar-assets";
import type { SidebarProps } from "../contracts";
import type { Section } from "./sidebar-data";
import { RAIL_AVATAR, RAIL_ITEM } from "../frame-layout";

function actions(s: SidebarProps) {
  const run = <T,>(work: Promise<T>, after?: (reply: T) => void) => {
    const scope = s.scope;
    void work
      .then((reply) => {
        if (scope !== s.scope) return;
        s.refresh();
        after?.(reply);
      })
      .catch((e) => {
        if (scope === s.scope) s.report(e);
      });
  };
  const t = (key: string) => s.t(ZH[key] ?? key, key);
  return { run, t };
}
function Item(p: {
  label: string;
  icon: keyof typeof symbols;
  run: () => void;
  danger?: boolean;
  stay?: boolean;
}) {
  return (
    <MenuItem
      {...menuItemLook()}
      destructive={p.danger}
      closeOnSelect={!p.stay}
      onSelect={p.run}
      accessibilityLabel={p.label}
    >
      <SidebarIcon name={p.icon} size={16} />
      <Text style={menuItemLabel({ danger: p.danger })}>{p.label}</Text>
    </MenuItem>
  );
}
function Rename(p: {
  label: string;
  value: string;
  done: () => void;
  save: (value: string) => void;
  limit: number;
}) {
  const draft = signal(p.value);
  let settled = false;
  const commit = (save: boolean) => {
    if (settled) return;
    settled = true;
    const name = draft().trim();
    p.done();
    if (save && name && name !== p.value) p.save(name);
  };
  return (
    <Input
      autoFocus
      value={draft()}
      accessibilityLabel={p.label}
      onChange={(e) => draft.set(e.value.slice(0, p.limit))}
      onSubmit={() => commit(true)}
      onBlur={() => commit(true)}
      onKeyDown={(e) => {
        if (!e.isComposing && e.key === "Escape") {
          commit(false);
        }
      }}
      style={{
        height: 30,
        fontSize: 13,
        color: colors.text,
        paddingHorizontal: 6,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.accent,
        borderRadius: 8,
      }}
    />
  );
}
const tint = (color?: string) =>
  inks[color as keyof typeof inks]?.[isDark() ? 1 : 0] ?? colors.text;
export function RowMenu(p: {
  sidebar: SidebarProps;
  entry: Target;
  isTile: boolean;
  children: JSX.Element;
}) {
  const s = p.sidebar,
    { run, t } = actions(s),
    armedDelete = signal(false),
    renaming = signal(false);
  const entry = () => p.entry,
    sections = () => s.team?.sections ?? [],
    bot = () => entry().kind === "bot",
    room = () => entry().kind === "room";
  const isMainBot = () =>
    bot() &&
    (entry().main ||
      s.team?.mainBotId === entry().id ||
      !!s.team?.mainBotIds?.includes(entry().id));
  const mainCount = () =>
    Math.max(s.team?.mainBotIds?.length ?? 0, s.targets.filter((b) => b.main).length);
  const move = (sectionId: string | null) =>
    run(s.api.call("set-flags", { id: entry().id, sectionId }));
  const newSection = () => run(s.api.call("section-save", { items: [entry().id] }));
  const label = () => t(bot() ? "Rename Bot" : "Rename group");
  const deleteLabel = () =>
    armedDelete() ? t("Click again to delete") : t(room() ? "Delete group" : "Delete");
  const copyId = () => {
    const target = entry();
    void Clipboard.writeText(
      bot() ? (target.sessionId ?? target.parts?.at(-1) ?? target.id) : target.id,
    ).catch(s.report);
  };
  return (
    <If
      when={renaming()}
      else={
        <ContextMenu
          {...menuPopup()}
          margin={8}
          onOpenChange={(e) => {
            if (e.open) armedDelete.set(false);
          }}
          trigger={p.children}
        >
          <If when={!p.isTile}>
            <Item
              icon="pinLine"
              label={t(entry().pinned ? "Unpin" : "Pin")}
              run={() => run(s.api.pin(entry().id, !entry().pinned))}
            />
            <If
              when={!!sections().length || !!entry().sectionId}
              else={<Item icon="plus" label={t("Move to new section…")} run={newSection} />}
            >
              <Submenu
                {...menuPopup()}
                offset={4}
                trigger={
                  <SubmenuRow
                    label={t("Move to section")}
                    lead={<SidebarIcon name="folder" size={16} />}
                  />
                }
                back={<SubmenuBack label={t("Move to section")} />}
              >
                <Each of={sections()} key={(sec) => sec.id}>
                  {(sec) => (
                    <MenuItem
                      {...menuItemLook()}
                      checked={entry().sectionId === sec().id}
                      onSelect={() => move(entry().sectionId === sec().id ? null : sec().id)}
                    >
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: tint(sec().color),
                        }}
                      />
                      <Text style={menuItemLabel()}>{sec().name}</Text>
                    </MenuItem>
                  )}
                </Each>
                <If when={!!entry().sectionId}>
                  <Item icon="back" label={t("Remove from section")} run={() => move(null)} />
                </If>
                <Item icon="plus" label={t("Move to new section…")} run={newSection} />
              </Submenu>
            </If>
          </If>
          <If when={bot() || room()}>
            <If when={!!s.markUnread}>
              <Item
                icon="unread"
                label={t("Mark as Unread")}
                run={() => s.markUnread?.(keyOf(entry()))}
              />
            </If>
            <View style={menuSeparator()} />
            <If when={bot()}>
              <Item icon="pencil" label={label()} run={() => renaming.set(true)} />
            </If>
            <If when={!!s.edit}>
              <Item
                icon="settings"
                label={t(bot() ? "Edit Bot" : "Group settings")}
                run={() => s.edit?.(entry())}
              />
            </If>
            <If when={room()}>
              <Item icon="pencil" label={label()} run={() => renaming.set(true)} />
            </If>
            <If when={bot() && !entry().private}>
              <Item
                icon="duplicate"
                label={t("Duplicate")}
                run={() => run(s.api.duplicate(entry().id), (copy) => s.select("bot:" + copy.id))}
              />
            </If>
            <If when={bot() && (isMainBot() ? mainCount() > 1 : !entry().private)}>
              <Item
                icon="starline"
                label={t(isMainBot() ? "Remove Main Bot role" : "Make Main Bot")}
                run={() => run(s.api.main(entry().id, !isMainBot()))}
              />
            </If>
            <View style={menuSeparator()} />
            <Item icon="copy" label={t("Copy conversation ID")} run={copyId} />
            <If when={!isMainBot()}>
              <View style={menuSeparator()} />
              <Item
                icon="hide"
                label={t("Hide from sidebar")}
                run={() => run(s.api.call("set-flags", { id: entry().id, hidden: true }))}
              />
              <Item
                icon="trash"
                danger
                stay={!armedDelete()}
                label={deleteLabel()}
                run={() => {
                  if (!armedDelete()) armedDelete.set(true);
                  else run(s.api.remove(entry()));
                }}
              />
            </If>
          </If>
        </ContextMenu>
      }
    >
      <Rename
        label={label()}
        value={entry().name}
        limit={64}
        done={() => renaming.set(false)}
        save={(name) => run(s.api.update(entry(), { name }))}
      />
    </If>
  );
}
const SECTION_COLORS = ["blue", "orange", "green", "violet", "rose"];
export function SectionBlock(p: {
  sidebar: SidebarProps;
  section: Section;
  entries: Target[];
  children: JSX.Element;
}) {
  const s = p.sidebar,
    { run, t } = actions(s),
    renaming = signal(false),
    sec = () => p.section,
    collapsed = () => !!sec().collapsed;
  const sections = () => s.team?.sections ?? [],
    index = () => sections().findIndex((entry) => entry.id === sec().id);
  const name = () => sec().name ?? t("New section"),
    botsInSec = computed(() => p.entries.filter((target) => target.kind === "bot"));
  const save = (patch: { collapsed?: boolean; color?: string | null; name?: string }) =>
    run(s.api.call("section-save", { id: sec().id, ...patch }));
  const rename = () => {
    if (s.rail) s.toggleRail?.();
    renaming.set(true);
  };
  const move = (delta: number) => {
    const next = sections().map((entry) => entry.id);
    const target = index() + delta;
    if (target < 0 || target >= next.length) return;
    const [picked] = next.splice(index(), 1);
    next.splice(target, 0, picked);
    run(s.api.call("section-order", { ids: next }));
  };
  const folderRoom = (): Target => ({
    kind: "room",
    id: sec().id,
    name: name(),
    members: botsInSec().map((bot) => bot.id),
  });
  return (
    <View onKeyDown={e=>{if(e.key==="F2"&&!e.isComposing&&!renaming())rename()}}
      style={
        s.rail
          ? {
              width: RAIL_ITEM,
              borderRadius: 16,
              alignItems: "center",
              backgroundColor: alpha(tint(sec().color), sec().color ? 0.13 : 0.05),
            }
          : { gap: 3, marginTop: 6, borderRadius: 12 }
      }
    >
      <If
        when={renaming()}
        else={
          <ContextMenu
            margin={8}
            {...menuPopup()}
            trigger={
              <Button
                accessibilityLabel={name()}
                accessibilityState={{ expanded: !collapsed() }}
                testID={"bot-section-" + sec().id}
                tooltip={<Tip label={`${name()} (${p.entries.length})`} />}
                onPress={() => save({ collapsed: !collapsed() })}
                hoverStyle={{ backgroundColor: colors.sidebarSelected }}
                style={
                  s.rail
                    ? {
                        width: RAIL_ITEM,
                        height: collapsed() ? RAIL_ITEM : 24,
                        borderRadius: 16,
                        alignItems: "center",
                        justifyContent: "center",
                      }
                    : {
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        height: 30,
                        paddingLeft: 6,
                        paddingRight: 8,
                        borderRadius: 8,
                      }
                }
              >
                <If
                  when={s.rail && collapsed()}
                  else={<SidebarIcon name={collapsed() ? "right" : "down"} size={14} />}
                >
                  <If when={!!botsInSec().length} else={<SidebarIcon name="folder" size={22} />}>
                    <Avatar target={folderRoom()} team={s.team} size={RAIL_AVATAR} />
                  </If>
                </If>
                <If when={!s.rail}>
                  <If when={!!sec().color}>
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: tint(sec().color),
                      }}
                    />
                  </If>
                  <Text
                    style={{
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: "600",
                      color: colors.muted,
                      flexShrink: 1,
                      numberOfLines: 1,
                    }}
                  >
                    {name()}
                  </Text>
                  <Text
                    style={{ fontSize: 11, lineHeight: 16, fontWeight: "500", color: colors.faint }}
                  >
                    {p.entries.length}
                  </Text>
                  <If when={collapsed()}>
                    <View
                      style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center" }}
                    >
                      <Each of={botsInSec().slice(0, 3)} key={keyOf}>
                        {(bot, i) => (
                          <View
                            style={{
                              marginLeft: i() ? -5 : 0,
                              backgroundColor: colors.sidebar,
                              borderRadius: 9,
                            }}
                          >
                            <Avatar target={bot()} main={false} size={18} />
                          </View>
                        )}
                      </Each>
                      <If when={botsInSec().length > 3}>
                        <Text style={{ fontSize: 11, marginLeft: 3, color: colors.faint }}>
                          +{botsInSec().length - 3}
                        </Text>
                      </If>
                    </View>
                  </If>
                </If>
              </Button>
            }
          >
            <Item icon="pencil" label={t("Rename section")} run={rename} />
            <Item icon="plus" label={t("Create new Bot")} run={() => s.create("bot", sec().id)} />
            <View style={menuSeparator()} />
            <Submenu
              {...menuPopup()}
              offset={4}
              trigger={<SubmenuRow label={t("Section color")} />}
              back={<SubmenuBack label={t("Section color")} />}
            >
              <Each of={["", ...SECTION_COLORS]} key={(item) => item}>
                {(item) => (
                  <MenuItem
                    {...menuItemLook()}
                    checked={(sec().color ?? "") === item()}
                    onSelect={() => save({ color: item() || null })}
                  >
                    <View
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 7,
                        backgroundColor: item() ? tint(item()) : colors.sidebarSelected,
                      }}
                    />
                    <Text style={menuItemLabel()}>
                      {t(item() ? item()[0].toUpperCase() + item().slice(1) : "None")}
                    </Text>
                  </MenuItem>
                )}
              </Each>
            </Submenu>
            <If when={index() > 0}>
              <Item icon="up" label={t("Move section up")} run={() => move(-1)} />
            </If>
            <If when={index() < sections().length - 1}>
              <Item icon="down" label={t("Move section down")} run={() => move(1)} />
            </If>
            <View style={menuSeparator()} />
            <Item
              icon="trash"
              label={t("Ungroup section")}
              run={() => run(s.api.call("section-delete", { id: sec().id }))}
            />
          </ContextMenu>
        }
      >
        <Rename
          label={t("Rename section")}
          value={name()}
          limit={32}
          done={() => renaming.set(false)}
          save={(name) => save({ name })}
        />
      </If>
      <If when={!collapsed()}>{p.children}</If>
    </View>
  );
}
