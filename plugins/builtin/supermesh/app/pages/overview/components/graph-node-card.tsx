/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/graph-node-card.tsx */
import { Text, View } from "nsh";
import { AgentIcon, ChannelsIcon, Layers2Icon, SupermeshIcon, TasksIcon } from "../../../components/icons";
import { colors, Press, smColor, Tag, type SmTone } from "../../../components/primitives";
import { useTranslation } from "../../../hooks/use-translation";
import type { DshSupermeshKey } from "../../../locale";
import type { GraphNode } from "../../../types";

const TASK_STATUS_META: Record<string, { label: DshSupermeshKey; tone: SmTone }> = {
  needs_human: { label: "ticketStageNeedsHuman", tone: "warn" },
  ready: { label: "ticketStatusReady", tone: "warn" },
  running: { label: "ticketStatusRunning", tone: "info" },
  queued: { label: "graphQueued", tone: "quiet" },
  paused: { label: "ticketStatusPaused", tone: "warn" },
  error: { label: "overviewStatusIntervention", tone: "danger" },
  ended: { label: "ticketStageEnded", tone: "success" },
  done: { label: "graphDone", tone: "success" },
  cancelled: { label: "graphCancelled", tone: "quiet" },
};

function NodeKindIcon(props: { kind: GraphNode["kind"]; tint: string }) {
  return (
    <>
      <If when={props.kind === "channel"}>
        <ChannelsIcon width={18} height={18} color={props.tint} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind === "task"}>
        <TasksIcon width={18} height={18} color={props.tint} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind === "session"}>
        <AgentIcon width={18} height={18} color={props.tint} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind === "stack"}>
        <Layers2Icon width={18} height={18} color={props.tint} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind === "orchestrator" || props.kind === "route"}>
        <SupermeshIcon width={18} height={18} color={props.tint} style={{ flexShrink: 0 }} />
      </If>
    </>
  );
}

export function GraphNodeCard(props: { node: GraphNode; selected: boolean; onSelect: () => void }) {
  const { t } = useTranslation();

  const statusMeta = () =>
    props.node.kind === "task" && props.node.status in TASK_STATUS_META
      ? TASK_STATUS_META[props.node.status]
      : undefined;

  const isStack = () => props.node.kind === "stack";
  const isStackedChannel = () => props.node.kind === "channel" && Boolean(props.node.stackKey);
  const stackTitle = () => t(props.node.label, { count: props.node.stackCount ?? 0 });
  const subText = () =>
    props.node.waiting
      ? t("graphWaiting")
      : props.node.subtitle ?? (props.node.status === "not_created" ? t("graphNotCreated") : null);

  return (
    <If
      when={!isStack() && !isStackedChannel()}
      else={
        <View style={{ position: "relative", width: "100%", height: "100%", paddingBottom: 10 }}>
          <View
            style={{
              position: "absolute",
              left: 12,
              right: 12,
              bottom: 2,
              height: 12,
              borderBottomLeftRadius: 12,
              borderBottomRightRadius: 12,
              borderWidth: 1,
              borderTopWidth: 0,
              borderColor: colors.border,
              backgroundColor: colors.raised,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 6,
              right: 6,
              bottom: 6,
              height: 12,
              borderBottomLeftRadius: 12,
              borderBottomRightRadius: 12,
              borderWidth: 1,
              borderTopWidth: 0,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            }}
          />
          <Press
            hoverStyle={{ borderColor: smColor("blue"), backgroundColor: colors.raised }}
            onPress={props.onSelect}
            accessibilityLabel={
              isStack()
                ? `${stackTitle()} ${t("graphClickToExpand")}`
                : `${t(props.node.label)}${props.node.subtitle ? ` ${props.node.subtitle}` : ""} ${t("graphClickToExpand")}`
            }
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderStyle: isStack() ? "dashed" : "solid",
              borderColor: colors.border,
              backgroundColor: colors.surface,
              paddingHorizontal: 12,
            }}
          >
            <NodeKindIcon kind={props.node.kind} tint={isStack() ? smColor("blue") : colors.muted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1 }}>
                {isStack() ? stackTitle() : t(props.node.label)}
              </Text>
              <If when={isStack()} else={
                <If when={!!props.node.subtitle}>
                  <Text style={{ fontSize: 11, lineHeight: 18, color: colors.faint, numberOfLines: 1 }}>
                    {props.node.subtitle!}
                  </Text>
                </If>
              }>
                <Text style={{ fontSize: 11, lineHeight: 18, color: smColor("blue"), numberOfLines: 1 }}>
                  {t("graphClickToExpand")}
                </Text>
              </If>
            </View>
          </Press>
        </View>
      }
    >
      <Press
        hoverStyle={{ borderColor: smColor("blue"), backgroundColor: colors.raised }}
        onPress={props.onSelect}
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={`${t(props.node.label)}${props.node.subtitle ? ` ${props.node.subtitle}` : ""}${props.node.waiting ? ` ${t("graphWaiting")}` : ""}${statusMeta() ? ` ${t(statusMeta()!.label)}` : ""}`}
        style={{
          width: "100%",
          height: "100%",
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          borderRadius: 12,
          borderWidth: 1,
          borderStyle: props.node.waiting ? "dashed" : "solid",
          borderColor: props.selected ? smColor("blue") : colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 12,
        }}
      >
        <NodeKindIcon kind={props.node.kind} tint={colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
            <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text, numberOfLines: 1, flexShrink: 1 }}>
              {t(props.node.label)}
            </Text>
            <If when={!!statusMeta()}>
              <Tag tone={statusMeta()!.tone} style={{ height: 18, paddingHorizontal: 5 }}>
                {t(statusMeta()!.label)}
              </Tag>
            </If>
          </View>
          <If when={!!subText()}>
            <Text style={{ fontSize: 11, lineHeight: 18, color: colors.faint, numberOfLines: 1 }}>
              {subText()!}
            </Text>
          </If>
        </View>
      </Press>
    </If>
  );
}
