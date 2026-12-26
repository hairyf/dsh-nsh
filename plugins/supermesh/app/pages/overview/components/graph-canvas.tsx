/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/graph-canvas.tsx */
import { Canvas, signal, Text, View } from "nsh";
import {
  AgentIcon,
  ChannelsIcon,
  FitViewIcon,
  MaximizeIcon,
  MinimizeIcon,
  SupermeshIcon,
  TasksIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "../../../components/icons";
import { alpha, Button, colors, Icon, Press, smColor } from "../../../components/primitives";
import { AGENT_GRAPH } from "../../../config/constants";
import { useDshContext } from "../../../hooks/use-dsh-context";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import type { AgentGraphEdge, GraphNode } from "../../../types";
import { drawGraphEdge } from "./graph-edge-path";
import { graphBounds, zoomViewportAt, type GraphContainer, type GraphGroup } from "./graph-layout";
import { GraphNodeCard } from "./graph-node-card";

function traceRoundedRect(c: any, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.lineTo(x + w - rad, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rad);
  c.lineTo(x + w, y + h - rad);
  c.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  c.lineTo(x + rad, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rad);
  c.lineTo(x, y + rad);
  c.quadraticCurveTo(x, y, x + rad, y);
  c.closePath();
}

function SelectedNodeIcon(props: { kind: GraphNode["kind"] }) {
  return (
    <>
      <If when={props.kind === "channel"}>
        <ChannelsIcon width={16} height={16} color={colors.muted} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind === "task"}>
        <TasksIcon width={16} height={16} color={colors.muted} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind === "session"}>
        <AgentIcon width={16} height={16} color={colors.muted} style={{ flexShrink: 0 }} />
      </If>
      <If when={props.kind !== "channel" && props.kind !== "task" && props.kind !== "session"}>
        <SupermeshIcon width={16} height={16} color={colors.muted} style={{ flexShrink: 0 }} />
      </If>
    </>
  );
}

function selectedStatusText(status: string): Parameters<ReturnType<typeof useTranslation>["t"]>[0] {
  switch (status) {
    case "not_created": return "graphNotCreated";
    case "queued": return "graphQueued";
    case "running": return "graphRunning";
    case "background": return "graphBackground";
    case "ready": return "ticketStatusReady";
    case "done": return "graphDone";
    case "cancelled": return "graphCancelled";
    case "paused": return "ticketStatusPaused";
    case "error": return "overviewStatusIntervention";
    case "needs_human": return "ticketStageNeedsHuman";
    case "ended": return "ticketStageEnded";
    default: return "graphIdle";
  }
}

export function GraphCanvas(props: {
  nodes: readonly GraphNode[];
  edges: readonly AgentGraphEdge[];
  groups: readonly GraphGroup[];
  containers?: readonly GraphContainer[];
  fullscreen?: boolean;
  onToggleExpand?: (stackKey: string) => void;
}) {
  const { t } = useTranslation();
  const ctx = useDshContext();
  const { zoomGraph, panGraph, setGraphView, setGraphFullscreen, selectAgent, openTicket } = useActions();
  const graph = () => useStore(state => state.graph);
  const zoom = () => graph().zoom;
  const selectedId = () => graph().selectedId;
  const fullscreen = () => Boolean(props.fullscreen ?? graph().fullscreen);
  const viewportSize = signal({ width: 960, height: 520 });

  const containers = () => props.containers ?? [];
  const bounds = () => graphBounds(props.nodes, containers());
  const scale = () => Math.max(AGENT_GRAPH.zoomMin, Math.min(AGENT_GRAPH.zoomMax, zoom()));

  // Zoom is in screen points per graph unit; x/y move the camera in graph units.
  const offsetX = () => viewportSize().width / 2 - (bounds().width / 2 + graph().x) * scale();
  const offsetY = () => viewportSize().height / 2 - (bounds().height / 2 + graph().y) * scale();
  const zoomAt = (position: { x: number; y: number }, factor: number) => {
    const vp = viewportSize();
    const { x, y, zoom } = graph();
    setGraphView(zoomViewportAt(vp, { x, y, zoom }, zoom * factor, position, vp));
  };
  let drag: { x: number; y: number } | undefined;

  const resetGraph = () => {
    const vp = viewportSize();
    const b = bounds();
    const fit = Math.min(vp.width / b.width, vp.height / b.height);
    const clamped = Math.max(AGENT_GRAPH.zoomMin, Math.min(1, Number.isFinite(fit) && fit > 0 ? fit : 1));
    setGraphView({ zoom: clamped, x: 0, y: 0 });
  };

  const selected = () => props.nodes.find(node => node.id === selectedId() && node.kind !== "stack");

  const boxes = () => props.groups.flatMap((group, index) => {
    const members = props.nodes.filter(node => group.nodeIds.includes(node.id));
    if (!members.length) return [];
    const inset = 16 + index * 6;
    const gx = Math.min(...members.map(node => node.x)) - inset;
    const gy = Math.min(...members.map(node => node.y)) - 12 - index * 6;
    return [{
      ...group,
      x: gx,
      y: gy,
      width: Math.max(...members.map(node => node.x)) + AGENT_GRAPH.nodeWidth + inset - gx,
      height: Math.max(...members.map(node => node.y)) + AGENT_GRAPH.nodeHeight + 16 + index * 6 - gy,
    }];
  });

  const ToolbarIconButton = (p: { label: string; disabled?: boolean; onPress: () => void; icon: any }) => (
    <Press
      disabled={p.disabled}
      accessibilityLabel={p.label}
      onPress={p.onPress}
      style={{
        width: 28,
        height: 28,
        borderRadius: 7,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {p.icon}
    </Press>
  );

  return (
    <View style={{ flex: fullscreen() ? 1 : undefined, minHeight: 0 }}>
      <View
        onLayout={({ bounds: rect }) => {
          if (rect.size.width > 0 && rect.size.height > 0) {
            viewportSize.set({ width: rect.size.width, height: rect.size.height });
          }
        }}
        style={{
          position: "relative",
          flex: fullscreen() ? 1 : undefined,
          height: fullscreen() ? undefined : 520,
          minHeight: 380,
          backgroundColor: colors.surface,
          overflow: "hidden",
        }}
      >
        <View
          accessibilityLabel={t("graphTitle")}
          style={{ flex: 1, overflow: "hidden", cursor: "grab" }}
          onWheel={({ position, delta, deltaMode, modifiers }) => {
            const unit = deltaMode === "lines" ? 40 : 1;
            const dy = Math.max(-120, Math.min(120, delta.y * unit));
            if (dy) zoomAt(position, Math.exp(-dy * (modifiers.control ? 0.008 : 0.0022)));
            else if (delta.x) panGraph(delta.x * unit / scale(), 0);
          }}
          onPinch={({ position, delta }) => zoomAt(position, 1 + delta)}
          onMouseMove={({ position, pressedButton }) => {
            if (pressedButton !== "left") { drag = undefined; return; }
            if (drag) panGraph((drag.x - position.x) / scale(), (drag.y - position.y) / scale());
            drag = position;
          }}
          onMouseUp={() => { drag = undefined; }}
          onMouseLeave={() => { drag = undefined; }}
        >
          <Canvas
            style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", pointerEvents: "none" }}
            draw={(c, { width, height }) => {
              c.clearRect(0, 0, width, height);
              const s = scale();
              const blue = smColor("blue");

              c.save();
              c.translate(offsetX(), offsetY());
              c.scale(s, s);

              for (const group of boxes()) {
                c.save();
                traceRoundedRect(c, group.x, group.y, group.width, group.height, 18);
                c.fillStyle = alpha(blue, 0.03);
                c.fill();
                c.setLineDash([6, 5]);
                c.strokeStyle = alpha(blue, 0.5);
                c.lineWidth = 1.2;
                c.stroke();
                c.setLineDash([]);
                c.fillStyle = blue;
                c.font = "13px sans-serif";
                c.fillText(group.label, group.x + 12, group.y - 10);
                c.restore();
              }

              for (const container of containers()) {
                c.save();
                traceRoundedRect(c, container.x, container.y, container.width, container.height, 16);
                c.fillStyle = alpha(colors.surface, 0.78);
                c.fill();
                c.setLineDash([5, 4]);
                c.strokeStyle = colors.border;
                c.lineWidth = 1.2;
                c.stroke();
                c.restore();
              }

              for (const edge of props.edges) {
                drawGraphEdge(c, edge, props.nodes, containers(), selectedId(), t);
              }

              c.restore();
            }}
          />

          <Each of={containers()} key={container => container.id}>
            {container => {
              const s = scale;
              return (
                <View
                  style={{
                    position: "absolute",
                    left: offsetX() + (container().x + 14) * s(),
                    top: offsetY() + (container().y + 6) * s(),
                    width: (container().width - 28) * s(),
                    height: 26 * s(),
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text style={{ fontSize: 11, fontWeight: "500", color: colors.muted, numberOfLines: 1, flexShrink: 1 }}>
                    {t(
                      container().kind === "task"
                        ? "graphExpandedTasks"
                        : container().kind === "channel"
                          ? "graphExpandedChannels"
                          : "graphExpandedSessions",
                      { count: container().count },
                    )}
                  </Text>
                  <If when={!!props.onToggleExpand}>
                    <Press
                      onPress={() => props.onToggleExpand?.(container().stackKey)}
                      style={{
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        paddingHorizontal: 8,
                        paddingVertical: 2,
                        flexShrink: 0,
                      }}
                    >
                      <Text style={{ fontSize: 11, color: colors.muted }}>{t("graphCollapse")}</Text>
                    </Press>
                  </If>
                </View>
              );
            }}
          </Each>

          <Each of={[...props.nodes]} key={node => node.id}>
            {node => {
              const w = AGENT_GRAPH.nodeWidth;
              const h = () => (node().kind === "stack" || node().stackKey ? AGENT_GRAPH.nodeHeight + 12 : AGENT_GRAPH.nodeHeight);
              const s = scale;
              return (
                <View
                  style={{
                    position: "absolute",
                    left: offsetX() + node().x * s() - (w * (1 - s())) / 2,
                    top: offsetY() + node().y * s() - (h() * (1 - s())) / 2,
                    width: w,
                    height: h(),
                    transform: [{ scale: s() }],
                  }}
                >
                  <GraphNodeCard
                    node={node()}
                    selected={selectedId() === node().id}
                    onSelect={() => {
                      if (node().stackKey && props.onToggleExpand)
                        props.onToggleExpand(node().stackKey!);
                      else
                        selectAgent(node().id);
                    }}
                  />
                </View>
              );
            }}
          </Each>
        </View>

        <View
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 2,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface,
            padding: 4,
          }}
        >
          <ToolbarIconButton
            label={t("graphZoomOut")}
            disabled={zoom() <= AGENT_GRAPH.zoomMin}
            onPress={() => zoomGraph(-0.2)}
            icon={<ZoomOutIcon width={16} height={16} color={colors.text} />}
          />
          <Text style={{ minWidth: 40, textAlign: "center", fontSize: 12, color: colors.muted, fontVariant: ["tabular-nums"] }}>
            {`${Math.round(zoom() * 100)}%`}
          </Text>
          <ToolbarIconButton
            label={t("graphZoomIn")}
            disabled={zoom() >= AGENT_GRAPH.zoomMax}
            onPress={() => zoomGraph(0.2)}
            icon={<ZoomInIcon width={16} height={16} color={colors.text} />}
          />
          <ToolbarIconButton
            label={t("graphFit")}
            onPress={resetGraph}
            icon={<FitViewIcon width={16} height={16} color={colors.text} />}
          />
          <ToolbarIconButton
            label={t(fullscreen() ? "graphExitFullscreen" : "graphFullscreen")}
            onPress={() => setGraphFullscreen(!fullscreen())}
            icon={
              fullscreen()
                ? <MinimizeIcon width={16} height={16} color={colors.text} />
                : <MaximizeIcon width={16} height={16} color={colors.text} />
            }
          />
        </View>
      </View>

      <If when={!!selected()}>
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.border,
            backgroundColor: colors.surface,
            paddingHorizontal: 20,
            paddingVertical: 12,
            gap: 6,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <SelectedNodeIcon kind={selected()!.kind} />
            <Text style={{ fontSize: 12, fontWeight: "500", color: colors.text }}>
              {`${t(selected()!.label)}${selected()!.subtitle ? ` · ${selected()!.subtitle}` : ""}`}
            </Text>
            <Text style={{ fontSize: 12, color: colors.faint }}>
              {t(selectedStatusText(selected()!.status))}
            </Text>
            <View style={{ marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 8 }}>
              <If when={!!selected()!.sessionId}>
                <Button
                  size="small"
                  variant="secondary"
                  label={t("overviewOpenSession")}
                  onPress={() => ctx.uiWorkspace.openSession(selected()!.sessionId!)}
                />
              </If>
              <If when={!!selected()!.taskId}>
                <Button
                  size="small"
                  variant="secondary"
                  label={t("overviewOpenDetails")}
                  onPress={() => {
                    const tid = selected()?.taskId;
                    if (tid) openTicket(tid);
                  }}
                />
              </If>
            </View>
          </View>

          <If when={selected()!.kind === "task" && (selected()!.sessions?.length ?? 0) > 0}>
            <View style={{ marginLeft: 8, gap: 2 }}>
              <Each of={selected()!.sessions ?? []} key={session => session.id}>
                {(session, idx) => {
                  const isLast = () => idx() === (selected()!.sessions?.length ?? 1) - 1;
                  const statusText = () =>
                    t(session().waiting ? "graphWaiting" : session().status === "running" ? "graphRunning" : session().status === "queued" ? "graphQueued" : "graphIdle");
                  return (
                    <View style={{ position: "relative", minHeight: 24, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingLeft: 20, paddingVertical: 2 }}>
                      <View
                        style={{
                          position: "absolute",
                          left: 0,
                          top: 0,
                          width: 1,
                          height: isLast() ? "50%" : "100%",
                          backgroundColor: colors.border,
                        }}
                      />
                      <View
                        style={{
                          position: "absolute",
                          left: 0,
                          top: "50%",
                          width: 14,
                          height: 1,
                          backgroundColor: colors.border,
                        }}
                      />
                      <AgentIcon width={15} height={15} color={colors.muted} style={{ flexShrink: 0 }} />
                      <Text style={{ fontSize: 12, color: colors.text }}>
                        {`${t("graphSession")}${session().label ? ` · ${session().label}` : ""}`}
                      </Text>
                      <If
                        when={!!session().sessionId}
                        else={<Text style={{ fontSize: 12, color: colors.faint }}>{statusText()}</Text>}
                      >
                        <Press group hoverStyle={{}}
                          accessibilityLabel={`${statusText()} · ${t("overviewOpenSession")}`}
                          onPress={() => ctx.uiWorkspace.openSession(session().sessionId!)}
                          style={{ flexDirection: "row", alignItems: "center", gap: 3 }}
                        >
                          <Text class="group-hover:underline" style={{ fontSize: 12, color: smColor("blue") }}>{statusText()}</Text>
                          <Icon name="external" size={12} tint={smColor("blue")} />
                        </Press>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
