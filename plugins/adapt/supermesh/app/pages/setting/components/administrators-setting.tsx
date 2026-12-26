/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/setting/components/administrators-setting.tsx */
import { signal, Text, View } from "nsh";
import { createMutation, createQuery, useQueryClient } from "nsh-query";
import {
  getApiSupermeshAdministrator,
  getApiSupermeshChatMember,
  putApiSupermeshChannelIdAdministrators,
} from "../../../apis";
import { ChatAdminBind } from "../../../components/chat-admin-bind";
import {
  Button,
  colors,
  DropdownButton,
  Menu,
  MenuAction,
  menuPopup,
  smColor,
} from "../../../components/primitives";
import { channelKinds, CHANNELS } from "../../../config/channels";
import { keys } from "../../../config/query-keys";
import { useTranslation } from "../../../hooks/use-translation";
import { administratorSignature } from "../../../store/setting";
import type { OverviewChannelKind } from "../../../types";
import { ChatUserList } from "../../channel/detail/components/chat-user-list";
import { AdministratorsInput, isValidChannelAdministrator } from "./administrators-input";

type ChannelScope = OverviewChannelKind;
type Scope = "all" | ChannelScope;

let nextAdminSettingId = 0;

export function AdministratorsSetting(props: {
  value: string[];
  disabled: boolean;
  invalid: boolean;
  describedBy: string;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const id = `sm-admin-${++nextAdminSettingId}`;
  const client = useQueryClient();
  const scope = signal<Scope>("all");
  const scopeOpen = signal(false);
  const channelDraft = signal<{ channelId: ChannelScope; value: string[] } | null>(null);
  const notice = signal<"saved" | "failed" | null>(null);

  const administrators = createQuery(() => ({
    queryKey: keys.administrator,
    queryFn: () => getApiSupermeshAdministrator(),
  }));

  const channel = (): ChannelScope | null => {
    const s = scope();
    return s === "all" ? null : s;
  };

  const members = createQuery(() => ({
    queryKey: keys.chatMembers("qq"),
    queryFn: () => getApiSupermeshChatMember({ channel: "qq" }),
    enabled: channel() === "qq",
    refetchInterval: 8_000,
  }));

  const channelHelpId = `${id}-channel-help`;

  const saved = () => {
    const ch = channel();
    if (!ch) return [];
    return (administrators.data ?? [])
      .filter(row => row.channelId === ch && row.enabled)
      .map(row => row.identity);
  };

  const channelValue = () => {
    const ch = channel();
    const draft = channelDraft();
    return ch && draft?.channelId === ch ? draft.value : saved();
  };

  const channelDirty = () => {
    const ch = channel();
    const draft = channelDraft();
    return ch !== null
      && draft?.channelId === ch
      && administratorSignature(channelValue()) !== administratorSignature(saved());
  };

  const channelInvalid = () => {
    const val = channelValue();
    return val.length > 100 || val.some(name => !isValidChannelAdministrator(name));
  };

  const save = createMutation(() => ({
    mutationFn: (input: { channelId: ChannelScope; administrators: string[] }) =>
      putApiSupermeshChannelIdAdministrators({ id: input.channelId }, { administrators: input.administrators }),
    onMutate: () => notice.set(null),
    onError: () => notice.set("failed"),
    onSettled: () => client.invalidateQueries({ queryKey: keys.administrator }),
  }));

  const saveChannel = (channelId: ChannelScope) => {
    save.mutate({ channelId, administrators: channelValue() }, {
      onSuccess: () => {
        channelDraft.set(null);
        notice.set("saved");
      },
    });
  };

  const options = (): { id: Scope; label: string }[] => [
    { id: "all", label: t("settingAdministratorsAllChannels") },
    ...channelKinds.map(kind => ({ id: kind, label: t(CHANNELS[kind].label) })),
  ];

  const currentLabel = () => options().find(item => item.id === scope())?.label ?? "";

  const editChannel = (next: string[]) => {
    const ch = channel();
    if (ch) {
      channelDraft.set({ channelId: ch, value: next });
      notice.set(null);
    }
  };

  const selectScope = (next: Scope) => {
    scope.set(next);
    scopeOpen.set(false);
    channelDraft.set(null);
    notice.set(null);
  };

  return (
    <View style={{ minWidth: 0, gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.muted }}>{t("settingAdministratorsScope")}</Text>
        <Menu
          open={scopeOpen()}
          onOpenChange={({ open }) => scopeOpen.set(open)}
          align="start"
          placement="bottom"
          margin={8}
          offset={4}
          {...menuPopup()}
          trigger={
            <DropdownButton
              size="small"
              variant="secondary"
              label={currentLabel()}
              disabled={props.disabled || save.isPending}
              accessibilityLabel={t("settingAdministratorsScope")}
            />
          }
        >
          <Each of={options()} key={opt => opt.id}>
            {opt => (
              <MenuAction
                label={opt().label}
                checked={scope() === opt().id}
                onSelect={() => selectScope(opt().id)}
              />
            )}
          </Each>
        </Menu>
      </View>

      <If when={scope() === "all"} else={
        <View style={{ minWidth: 0, gap: 8 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>
            {t("settingAdministratorsChannelHelp", { name: currentLabel() })}
          </Text>

          <If when={!!administrators.error}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
              {t("settingChannelAdministratorsLoadFailed")}
            </Text>
          </If>

          <If when={administrators.isPending || (channel() === "qq" && members.isPending)}>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>{t("commonLoading")}</Text>
          </If>

          <If when={!administrators.error && !!administrators.data && !!channel()}>
            <View style={{ minWidth: 0, gap: 8 }}>
              <If when={channel() === "qq" && !!members.error}>
                <Text style={{ fontSize: 12, color: smColor("red") }}>{t("settingQqMembersFailed")}</Text>
              </If>

              <Each of={channel() ? [channel()!] : []} key={ch => ch}>
                {ch => (
                  <If when={ch() === "qq" || ch() === "feishu"} else={
                    <AdministratorsInput
                      id={`${id}-${ch()}-administrators`}
                      value={channelValue()}
                      disabled={props.disabled || save.isPending}
                      invalid={channelInvalid()}
                      describedBy={channelHelpId}
                      onChange={editChannel}
                      opaque={true}
                      placeholderKey="settingChannelAdministratorsPlaceholder"
                      invalidKey="settingChannelAdministratorsInvalid"
                    />
                  }>
                    <If when={(ch() === "qq" && members.isSuccess) || channelValue().length > 0}>
                      <ChatUserList
                        id={`${id}-${ch()}-administrators`}
                        value={channelValue()}
                        disabled={props.disabled || save.isPending}
                        describedBy={channelHelpId}
                        members={ch() === "qq" ? members.data?.members : undefined}
                        pickMode="member_id"
                        administratorMode={ch() === "qq" && members.isSuccess ? "picker" : "remove"}
                        onChange={editChannel}
                      />
                    </If>
                  </If>
                )}
              </Each>

              <If when={channelDirty()}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  <Button
                    size="small"
                    variant="primary"
                    busy={save.isPending}
                    disabled={props.disabled || save.isPending || channelInvalid()}
                    label={t(save.isPending ? "channelSaving" : "settingSave")}
                    onPress={() => {
                      const ch = channel();
                      if (ch) saveChannel(ch);
                    }}
                  />
                  <Button
                    size="small"
                    variant="ghost"
                    disabled={save.isPending}
                    label={t("settingDiscard")}
                    onPress={() => {
                      channelDraft.set(null);
                      notice.set(null);
                    }}
                  />
                </View>
              </If>

              <If when={notice() === "saved"}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}>
                  {t("settingChannelAdministratorsSaved", { name: currentLabel() })}
                </Text>
              </If>
              <If when={notice() === "failed"}>
                <Text style={{ fontSize: 12, lineHeight: 18, color: smColor("red") }}>
                  {t("settingChannelAdministratorsSaveFailed")}
                </Text>
              </If>
            </View>
          </If>

          <If when={channel() === "qq" || channel() === "feishu"}>
            <View style={{ marginTop: 8, minWidth: 0 }}>
              <Each of={channel() === "qq" || channel() === "feishu" ? [channel() as "qq" | "feishu"] : []} key={ch => ch}>
                {ch => (
                  <ChatAdminBind channelId={ch()} disabled={props.disabled || save.isPending} />
                )}
              </Each>
            </View>
          </If>
        </View>
      }>
        <View style={{ minWidth: 0, gap: 8 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>{t("settingAdministratorsAllHelp")}</Text>
          <AdministratorsInput
            id={`${id}-all-administrators`}
            value={props.value}
            disabled={props.disabled}
            invalid={props.invalid}
            describedBy={props.describedBy}
            onChange={props.onChange}
          />
        </View>
      </If>
    </View>
  );
}
