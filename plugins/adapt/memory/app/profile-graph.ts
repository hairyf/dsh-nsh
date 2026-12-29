import type { Point, Size } from "nsh";
import type { Memory } from "../controller";

export type ProfileNode = Point & {
  key: string;
  row?: Memory;
  tag?: string;
  label: string;
  width: number;
  radius: number;
  vx: number;
  vy: number;
  neighbors: Set<number>;
};
type Link = { source: number; target: number; length: number; shape: Point[] };
type Graph = Size & { nodes: ProfileNode[]; links: Link[] };
const tau = Math.PI * 2;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

// Show recent representatives of every kind before filling the remaining space.
export function profileRows(rows: Memory[]) {
  const recent = rows
    .filter(
      (row) => !row.remote?.expired && ["identity", "preference", "context"].includes(row.kind),
    )
    .sort((a, b) => b.updated - a.updated);
  const first = new Set(
    ["identity", "preference", "context"]
      .map((kind) => recent.find((row) => row.kind === kind))
      .filter((row): row is Memory => !!row),
  );
  return [...first, ...recent.filter((row) => !first.has(row))];
}

export function createGraph(rows: Memory[], { width, height }: Size): Graph {
  const nodes: ProfileNode[] = [];
  const links: Link[] = [];
  const center = { x: width / 2, y: height / 2 };
  const capacity = clamp(Math.floor((width * height) / 14500), 5, 64);
  const records = rows.slice(0, Math.ceil(capacity * 0.7));
  const tags = new Map<string, number[]>();
  const span = Math.min(148, width * 0.29);
  const reach = Math.min(height * 0.29, width * 0.23, Math.min(180, 100 + records.length * 5));
  const add = (key: string, label: string, position: Point, row?: Memory, tag?: string) => {
    const units = Array.from(label.slice(0, 40)).reduce(
      (n, char) => n + (char.charCodeAt(0) > 255 ? 1 : 0.59),
      0,
    );
    return (
      nodes.push({
        ...position,
        key,
        row,
        tag,
        label,
        width: Math.min(span, units * 15 + 16),
        vx: 0,
        vy: 0,
        radius: 0,
        neighbors: new Set(),
      }) - 1
    );
  };
  const connect = (source: number, target: number, length: number) => {
    nodes[source].neighbors.add(target);
    nodes[target].neighbors.add(source);
    links.push({ source, target, length, shape: [] });
  };
  add("user", "", center);
  nodes[0].width = 44;
  records.forEach((row, i) => {
    const angle = (tau * i) / records.length - 0.45;
    const length = reach * (1 + 0.16 * Math.sin(i * 2.4));
    const index = add(
      "row-" + row.id,
      (row.title || row.text).replace(/\s+/g, " ").trim(),
      {
        x: center.x + Math.cos(angle) * length * Math.min(1.7, width / height),
        y: center.y + Math.sin(angle) * length,
      },
      row,
    );
    connect(0, index, length);
    for (const tag of new Set(row.tags.map((tag) => tag.trim()).filter(Boolean))) {
      if (!tags.has(tag)) tags.set(tag, []);
      tags.get(tag)!.push(index);
    }
  });
  // One node per actual tag, linked to every displayed record that mentions it.
  const ranked = [...tags]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, capacity - records.length);
  ranked.forEach(([tag, parents], i) => {
    const parent = nodes[parents[0]];
    const angle =
      Math.atan2(parent.y - center.y, parent.x - center.x) + (i % 2 ? -1 : 1) * (0.6 + i * 0.19);
    const length = reach * 0.7;
    const index = add(
      "tag-" + tag,
      "#" + tag,
      { x: parent.x + length * Math.cos(angle), y: parent.y + length * Math.sin(angle) },
      undefined,
      tag,
    );
    for (const source of parents) connect(source, index, length);
  });
  for (const node of nodes)
    node.radius = node.row ? 4 + Math.sqrt(node.neighbors.size) * 1.5 : node.tag ? 3 : 0;
  const graph = { width, height, nodes, links };
  for (let i = 0; i < 150; i++) advance(graph, -1, 0);
  for (const node of nodes) {
    node.vx = 0;
    node.vy = 0;
  }
  return graph;
}

export function constrain(node: ProfileNode, { width, height }: Size) {
  const margin = node.radius ? node.width / 2 + 8 : 28;
  node.x = clamp(node.x, margin, width - margin);
  node.y = clamp(node.y, 32, height - 38);
}

// Damped link springs retain the release angle. Only the grabbed node is pinned.
export function advance(graph: Graph, held: number, time: number) {
  const { width, height, nodes, links } = graph;
  const aspect = clamp(width / height, 1, 1.7);
  for (const link of links) {
    const a = nodes[link.source],
      b = nodes[link.target];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const distance = Math.hypot(dx / aspect, dy) || 1;
    const stretch = (distance - link.length) / link.length;
    const pull = ((0.025 + 0.018 * Math.abs(stretch)) * (distance - link.length)) / distance;
    a.vx += (dx * pull) / a.neighbors.size;
    a.vy += (dy * pull) / a.neighbors.size;
    b.vx -= (dx * pull) / b.neighbors.size;
    b.vy -= (dy * pull) / b.neighbors.size;
  }
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const repel = 14 / (distance * distance);
      let fx = dx * repel,
        fy = dy * repel;
      const overlapX = (a.width + b.width) / 2 + (i ? 12 : 40) - Math.abs(dx);
      const overlapY = (i ? 44 : 76) - Math.abs(dy);
      if (overlapX > 0 && overlapY > 0) {
        if (overlapX < overlapY) fx += (Math.sign(dx) || 1) * overlapX * 0.12;
        else fy += (Math.sign(dy) || 1) * overlapY * 0.12;
      }
      a.vx -= fx;
      a.vy -= fy;
      b.vx += fx;
      b.vy += fy;
    }
  }
  nodes.forEach((node, i) => {
    if (i === held) {
      node.vx = node.vy = 0;
      return;
    }
    if (!i) {
      // The user is a soft anchor. Keep release close to critical damping.
      node.vx = node.vx * 0.82 + (width / 2 - node.x) * 0.032;
      node.vy = node.vy * 0.82 + (height / 2 - node.y) * 0.032;
    } else if (time) {
      const phase = i * 2.4;
      node.vx += Math.sin(time * 0.9 + phase) * 0.115 + Math.cos(time * 0.45 + phase) * 0.04;
      node.vy += Math.cos(time * 0.8 + phase) * 0.1 + Math.sin(time * 0.55 - phase) * 0.04;
    }
    const margin = node.width / 2 + Math.min(width * 0.08, 60);
    node.vx += (clamp(node.x, margin, width - margin) - node.x) * 0.05;
    node.vy += (clamp(node.y, height * 0.18, height * 0.82) - node.y) * 0.05;
    node.vx *= 0.8;
    node.vy *= 0.8;
    node.x += node.vx;
    node.y += node.vy;
    constrain(node, graph);
  });

  // Two flexible control points lag the moving ends. The middle of each
  // strand sags under its own weight, while tension limits its excursion.
  for (const link of links) {
    const a = nodes[link.source],
      b = nodes[link.target];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    const slack = Math.min(32, distance * 0.22, link.length * 0.24);
    const phase = link.target * 2.4 + link.source;
    for (let i = 0; i < 2; i++) {
      const f = i === 0 ? 0.32 : 0.68;
      const wave = time ? Math.sin(time * 1.25 + phase - i * 0.85) * 0.42 : 0;
      const bend = Math.sin(phase) * 0.55 + wave;
      const x = a.x + dx * f - (slack * bend * dy) / (distance || 1);
      const y = a.y + dy * f + slack * (0.68 + (bend * dx) / (distance || 1));
      const point = link.shape[i];
      if (!time || !point) link.shape[i] = { x, y };
      else {
        point.x += (x - point.x) * 0.21;
        point.y += (y - point.y) * 0.21;
      }
    }
  }
}

export function curve(a: ProfileNode, b: ProfileNode, link: Link, height: number) {
  const [c, d] = link.shape;
  const gap = Math.min(0.9, (a.radius || 22) / (Math.hypot(c.x - a.x, c.y - a.y) || 1));
  const startX = a.x + (c.x - a.x) * gap,
    startY = a.y + (c.y - a.y) * gap;
  // Sample the cubic in plot coordinates; the native line owns rasterization.
  return Array.from({ length: 17 }, (_, i) => {
    const t = i / 16,
      u = 1 - t;
    return {
      x: u ** 3 * startX + 3 * u * u * t * c.x + 3 * u * t * t * d.x + t ** 3 * b.x,
      y: height - (u ** 3 * startY + 3 * u * u * t * c.y + 3 * u * t * t * d.y + t ** 3 * b.y),
    };
  });
}
