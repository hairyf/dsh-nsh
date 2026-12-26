/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/ticket-header.tsx */
import { Text, View, type JSX } from "nsh";
import type { GetApiSupermeshTicketidResponse } from "../apis/index.type";
import { useDshContext } from "../hooks/use-dsh-context";
import { useTicketSessions } from "../hooks/use-ticket-sessions";
import { useTranslation } from "../hooks/use-translation";
import { PrStatus } from "../pages/ticket/detail/components/pr-status";
import { TICKET_DELIVERY_MODE_META, TICKET_STATUS_META } from "../pages/ticket/model";
import { Button, colors, DropdownButton, Menu, MenuAction, menuPopup, Tag } from "./primitives";

type Ticket = Pick<GetApiSupermeshTicketidResponse["ticket"], "title" | "status" | "deliveryMode">;
type PullRequest = Pick<GetApiSupermeshTicketidResponse["prSummary"], "prUrl" | "prState" | "ciState">;

export interface TicketAction {
  id: string;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  run: () => void;
}

export function TicketHeader(props: {
  ticketId: string;
  ticket: Ticket;
  pr: PullRequest;
  sessionId?: string | null;
  badges?: JSX.Element;
  children?: JSX.Element;
  actions?: TicketAction[];
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const sessions = useTicketSessions();
  const status = () => TICKET_STATUS_META[props.ticket.status];
  const items = (): TicketAction[] => {
    const availableSession = sessions().get(props.sessionId ?? "");
    const base = props.actions ?? [];
    return availableSession
      ? [{ id: "session", label: t("overviewOpenSession"), run: () => ctx.uiWorkspace.openSession(availableSession) }, ...base]
      : base;
  };
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Text style={{ fontSize: 12, color: colors.faint, fontVariant: ["tabular-nums"] }}>{props.ticketId}</Text>
        <Tag tone={status().tone === "warning" ? "warn" : (status().tone as any)}>{t(status().label)}</Tag>
        <Text style={{ fontSize: 12, color: colors.muted }}>{t(TICKET_DELIVERY_MODE_META[props.ticket.deliveryMode].label)}</Text>
        {props.badges}
        <PrStatus prSummary={props.pr} />
      </View>
      <Text style={{ fontSize: 19, fontWeight: "700", color: colors.text, lineHeight: 27 }}>{props.ticket.title}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 2 }}>
        {props.children}
        <If when={items().length === 1 && !items()[0]!.danger} else={
          <If when={items().length > 0}>
            <Menu margin={8} offset={4} {...menuPopup()} trigger={
              <DropdownButton size="small" variant="ghost" label={t("overviewMore")} />
            }>
              <Each of={items()} key={i => i.id}>
                {item => (
                  <MenuAction label={item().label} danger={item().danger} disabled={item().disabled} onSelect={() => item().run()} />
                )}
              </Each>
            </Menu>
          </If>
        }>
          <Button size="small" variant="secondary" disabled={items()[0]!.disabled} label={items()[0]!.label} onPress={() => items()[0]!.run()} />
        </If>
      </View>
    </View>
  );
}
