/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/followup.tsx */
import { Text, View } from "nsh";
import type { GetApiSupermeshTicketidResponse } from "../apis/index.type";
import { useTranslation } from "../hooks/use-translation";
import { colors, smColor } from "./primitives";

export type FollowupInfo = GetApiSupermeshTicketidResponse["followups"][number]["followup"];

const STATE_KEYS = {
  delivered: "mailboxFollowupStateDelivered",
  read: "mailboxFollowupStateRead",
  claimed: "mailboxFollowupStateClaimed",
  "handed-back": "mailboxFollowupStateHandedBack",
  released: "mailboxFollowupStateReleased",
  returned: "mailboxFollowupStateReturned",
  context: "mailboxFollowupStateContext",
  resolved: "mailboxFollowupStateResolved",
} as const;

const RELATION_KEYS = {
  source: "mailboxFollowupRelationSource",
  followed: "mailboxFollowupRelationFollowed",
  context: "mailboxFollowupRelationContext",
} as const;

function stateColor(followup: FollowupInfo): string {
  return followup.needsAction
    ? smColor("amber")
    : followup.state === "claimed" || followup.state === "read"
      ? smColor("blue")
      : colors.faint;
}

export function FollowupStateBadge(props: { followup: FollowupInfo }) {
  const { t } = useTranslation();
  return (
    <View style={{
      borderRadius: 6, borderWidth: 1, borderColor: stateColor(props.followup),
      paddingHorizontal: 6, paddingVertical: 1, alignSelf: "flex-start",
    }}>
      <Text style={{ fontSize: 11, fontWeight: "500", color: stateColor(props.followup) }}>
        {t(STATE_KEYS[props.followup.state])}
      </Text>
    </View>
  );
}

export function FollowupStateText(props: { followup: FollowupInfo }) {
  const { t } = useTranslation();
  return <Text style={{ fontSize: 11, color: stateColor(props.followup) }}>{t(STATE_KEYS[props.followup.state])}</Text>;
}

export function FollowupSummary(props: { followup: FollowupInfo }) {
  const { t } = useTranslation();
  const role = () => props.followup.ownerRole
    ? t(props.followup.ownerRole === "orchestrator" ? "mailboxFollowupRoleOrchestrator" : "mailboxFollowupRoleManager")
    : null;
  const owner = () => props.followup.owner?.role === "manager" && props.followup.owner.ticketId
    ? `${props.followup.owner.ticketId} · ${role()}`
    : props.followup.owner
      ? role()
      : props.followup.owners.length
        ? `${t("mailboxFollowupPendingOwner")} · ${props.followup.owners.map(item => item.ticketId).join("、")}（${t("mailboxFollowupRoleManager")}）`
        : t("mailboxFollowupNone");
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <Text style={{ fontSize: 11, color: colors.faint }}>{`${t("mailboxFollowupOwner")} `}<Text style={{ fontWeight: "500", color: colors.muted }}>{owner()}</Text></Text>
      <Text style={{ fontSize: 11, color: colors.faint }}>{t(props.followup.read ? "mailboxFollowupRead" : "mailboxFollowupUnread")}</Text>
      <Text style={{ fontSize: 11, color: colors.faint }}>{t(props.followup.claimed ? "mailboxFollowupClaimed" : "mailboxFollowupUnclaimed")}</Text>
      <Text style={{ fontSize: 11, fontWeight: props.followup.needsAction ? "500" : "400", color: props.followup.needsAction ? smColor("amber") : colors.faint }}>
        {t(props.followup.needsAction ? "mailboxFollowupNeedsAction" : "mailboxFollowupNoAction")}
      </Text>
      <If when={!!props.followup.relation}>
        <Text style={{ fontSize: 11, color: colors.faint }}>{t(RELATION_KEYS[props.followup.relation!])}</Text>
      </If>
    </View>
  );
}
