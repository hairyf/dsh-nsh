/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/graph-edge-path.tsx */
import { Canvas } from "nsh";
import { colors } from "../../../components/primitives";
import { AGENT_GRAPH, AGENT_GRAPH_EDGE_COLORS } from "../../../config/constants";
import { useTranslation } from "../../../hooks/use-translation";
import type { T } from "../../../locale";
import type { AgentGraphEdge, AgentGraphNode } from "../../../types";
import type { GraphContainer } from "./graph-layout";

export function drawGraphEdge(
  c: any,
  edge: AgentGraphEdge,
  nodes: readonly AgentGraphNode[],
  containers: readonly GraphContainer[],
  selectedId: string | null,
  t: T,
): void {
  const sourceNode = nodes.find(node => node.id === edge.source);
  const sourceContainer = sourceNode ? undefined : containers.find(container => container.id === edge.source);
  const targetNode = nodes.find(node => node.id === edge.target);
  const targetContainer = targetNode ? undefined : containers.find(container => container.id === edge.target);
  if ((!sourceNode && !sourceContainer) || (!targetNode && !targetContainer)) return;

  const gap = 8;
  const sourceStacked = Boolean(sourceNode?.stackKey);
  const sourceBox = sourceNode
    ? { x: sourceNode.x, y: sourceNode.y, width: AGENT_GRAPH.nodeWidth, height: AGENT_GRAPH.nodeHeight + (sourceStacked ? 10 : 0) }
    : { x: sourceContainer!.x, y: sourceContainer!.y, width: sourceContainer!.width, height: sourceContainer!.height };
  const targetBox = targetNode
    ? { x: targetNode.x, y: targetNode.y, width: AGENT_GRAPH.nodeWidth, height: AGENT_GRAPH.nodeHeight }
    : { x: targetContainer!.x, y: targetContainer!.y, width: targetContainer!.width, height: targetContainer!.height };

  const sourceCenterX = sourceBox.x + sourceBox.width / 2;
  const targetCenterX = targetBox.x + targetBox.width / 2;
  const vertical = Math.abs(sourceCenterX - targetCenterX) < 24;
  const down = targetBox.y >= sourceBox.y;

  const sx = vertical ? targetCenterX : sourceBox.x + sourceBox.width + gap;
  const sy = vertical
    ? (down ? sourceBox.y + sourceBox.height + gap : sourceBox.y - gap)
    : sourceBox.y + sourceBox.height / 2;
  const tx = vertical ? targetCenterX : targetBox.x - gap;
  const ty = vertical
    ? (down ? targetBox.y - gap : targetBox.y + targetBox.height + gap)
    : targetBox.y + targetBox.height / 2;

  const related = !selectedId || edge.source === selectedId || edge.target === selectedId;
  const tone = edge.kind === "flow" && sourceNode?.kind === "route" ? "dispatch" : edge.kind;
  const color = AGENT_GRAPH_EDGE_COLORS[tone];
  const label = edge.kind === "association" ? t("graphAssociation") : edge.kind === "dependency" ? t("graphDependency") : null;
  const isStackEdge = targetNode?.kind === "stack";

  const tail = 14;
  const endX = tx - tail;
  const middle = (sx + endX) / 2;

  c.save();
  c.globalAlpha = related ? (isStackEdge ? 0.72 : 1) : 0.22;
  c.strokeStyle = color;
  c.lineWidth = related && selectedId ? 1.8 : 1.35;
  c.lineCap = "round";
  c.lineJoin = "round";

  c.beginPath();
  if (edge.kind === "association" || isStackEdge) c.setLineDash([5, 4]);
  else c.setLineDash([]);
  c.moveTo(sx, sy);
  if (vertical) {
    c.lineTo(tx, ty);
  } else {
    c.bezierCurveTo(middle, sy, middle, ty, endX, ty);
    c.lineTo(tx, ty);
  }
  c.stroke();

  c.setLineDash([]);
  if (edge.kind !== "association") {
    c.beginPath();
    if (vertical) {
      const dir = down ? -6 : 6;
      c.moveTo(tx - 3.5, ty + dir);
      c.lineTo(tx, ty);
      c.lineTo(tx + 3.5, ty + dir);
    } else {
      c.moveTo(tx - 6, ty - 3.5);
      c.lineTo(tx, ty);
      c.lineTo(tx - 6, ty + 3.5);
    }
    c.stroke();
  }

  if (edge.bidirectional) {
    c.beginPath();
    if (vertical) {
      const dir = down ? 6 : -6;
      c.moveTo(sx - 3.5, sy + dir);
      c.lineTo(sx, sy);
      c.lineTo(sx + 3.5, sy + dir);
    } else {
      c.moveTo(sx + 6, sy - 3.5);
      c.lineTo(sx, sy);
      c.lineTo(sx + 6, sy + 3.5);
    }
    c.stroke();
  }

  if (label) {
    const lx = edge.kind === "dependency" ? sx - 10 : sx + 10;
    const ly = (sy + ty) / 2 + 4;
    c.font = "12px sans-serif";
    c.textAlign = edge.kind === "dependency" ? "end" : "start";
    if (typeof c.strokeText === "function") {
      c.strokeStyle = colors.surface;
      c.lineWidth = 6;
      c.lineJoin = "round";
      c.strokeText(label, lx, ly);
    }
    c.fillStyle = color;
    c.fillText(label, lx, ly);
  }

  c.restore();
}

export function GraphEdgePath(props: {
  edge: AgentGraphEdge;
  nodes: readonly AgentGraphNode[];
  containers?: readonly GraphContainer[];
  selectedId: string | null;
  width: number;
  height: number;
}) {
  const { t } = useTranslation();
  return (
    <Canvas
      style={{ position: "absolute", left: 0, top: 0, width: props.width, height: props.height, pointerEvents: "none" }}
      draw={(c, { width, height }) => {
        c.clearRect(0, 0, width, height);
        drawGraphEdge(c, props.edge, props.nodes, props.containers ?? [], props.selectedId, t);
      }}
    />
  );
}
