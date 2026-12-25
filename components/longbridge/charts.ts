export interface Series {
  name: string;
  values: (number | null)[];
  kind: string;
}
export interface ChartData {
  categories: string[];
  series: Series[];
}
export type Op =
  | {
      type: "line" | "polygon";
      points: number[];
      color: string;
      fill?: string;
      width?: number;
    }
  | { type: "rect"; x: number; y: number; w: number; h: number; color: string }
  | { type: "circle"; x: number; y: number; r: number; color: string }
  | {
      type: "text";
      x: number;
      y: number;
      text: string;
      color: string;
      size?: number;
    };
export const supported = new Set([
  "line",
  "area",
  "column",
  "bar",
  "pie",
  "donut",
  "dual-axes",
  "scatter",
  "histogram",
  "treemap",
  "funnel",
  "radar",
  "boxplot",
  "box",
]);
const numeric = (v: any): v is number =>
  typeof v === "number" && Number.isFinite(v);
const label = (row: any, i: number) =>
  String(
    row?.category ?? row?.time ?? row?.name ?? row?.label ?? row?.x ?? i + 1,
  );
export function chartData(spec: any): ChartData {
  if (!spec) return { categories: [], series: [] };
  if (spec.type === "histogram") {
    const samples = (Array.isArray(spec.data) ? spec.data : [])
      .map((v: any) => (typeof v === "number" ? v : v.value))
      .filter(numeric);
    if (!samples.length) return { categories: [], series: [] };
    const lo = Math.min(...samples),
      hi = Math.max(...samples),
      span = hi - lo || 1,
      n = Math.min(10, Math.max(1, Math.ceil(Math.sqrt(samples.length)))),
      counts = Array(n).fill(0);
    for (const value of samples)
      counts[Math.min(n - 1, Math.floor(((value - lo) / span) * n))]++;
    return {
      categories: counts.map(
        (_, i) =>
          `${fmt(lo + (span * i) / n)}–${fmt(lo + (span * (i + 1)) / n)}`,
      ),
      series: [{ name: "频数", values: counts, kind: "column" }],
    };
  }
  if (Array.isArray(spec.series)) {
    const series = spec.series.map((s: any) => ({
      name: s.name || s.label || s.axisYTitle || "",
      values: (Array.isArray(s.data) ? s.data : [])
        .slice(0, 2000)
        .map((v: any) => (numeric(v) ? v : null)),
      kind: s.type || spec.type,
    }));
    const count = Math.max(0, ...series.map((s: Series) => s.values.length));
    return {
      categories: Array.from({ length: count }, (_, i) =>
        String(spec.categories?.[i] ?? i + 1),
      ),
      series,
    };
  }
  const rows = Array.isArray(spec.data) ? spec.data.slice(0, 2000) : [];
  const categories: string[] = [];
  const series: Series[] = [];
  rows.forEach((row: any, i: number) => {
    const cat = label(row, i);
    if (!categories.includes(cat)) categories.push(cat);
  });
  rows.forEach((row: any, i: number) => {
    const name = row.group || "";
    let group = series.find((s) => s.name === name);
    if (!group) {
      group = { name, values: categories.map(() => null), kind: spec.type };
      series.push(group);
    }
    group.values[categories.indexOf(label(row, i))] = numeric(row.value)
      ? row.value
      : null;
  });
  return { categories, series };
}
export const fmt = (v: number) =>
  Math.abs(v) >= 1e9
    ? `${(v / 1e9).toFixed(1)}B`
    : Math.abs(v) >= 1e6
      ? `${(v / 1e6).toFixed(1)}M`
      : Math.abs(v) >= 1e4
        ? `${(v / 1e3).toFixed(1)}k`
        : Number(v.toFixed(2)).toString();
function extent(values: number[], zero = false): [number, number] {
  if (!values.length) return [0, 1];
  let lo = Math.min(...values),
    hi = Math.max(...values);
  if (zero) lo = Math.min(0, lo);
  if (lo === hi) {
    const d = Math.abs(lo) * 0.05 || 1;
    lo -= d;
    hi += d;
  }
  return [lo, hi];
}
export function boxes(spec: any) {
  const out: { name: string; values: number[] }[] = [];
  const samples = new Map<string, number[]>();
  const quantile = (a: number[], q: number) => {
    const p = (a.length - 1) * q,
      i = Math.floor(p);
    return a[i] + (a[Math.min(i + 1, a.length - 1)] - a[i]) * (p - i);
  };
  for (const [i, row] of (Array.isArray(spec.data)
    ? spec.data
    : []
  ).entries()) {
    const name = String(
      row.group ?? row.category ?? row.name ?? row.x ?? row.label ?? i + 1,
    );
    const summary = [row.min, row.q1, row.median, row.q3, row.max];
    if (summary.every(numeric)) out.push({ name, values: summary });
    else if (Array.isArray(row.value)) {
      const a = row.value.filter(numeric).sort((a: number, b: number) => a - b);
      if (a.length)
        out.push({
          name,
          values: [
            a[0],
            quantile(a, 0.25),
            quantile(a, 0.5),
            quantile(a, 0.75),
            a[a.length - 1],
          ],
        });
    } else if (numeric(row.value)) {
      const a = samples.get(name) || [];
      a.push(row.value);
      samples.set(name, a);
    }
  }
  for (const [name, a] of samples) {
    a.sort((a, b) => a - b);
    out.push({
      name,
      values: [
        a[0],
        quantile(a, 0.25),
        quantile(a, 0.5),
        quantile(a, 0.75),
        a[a.length - 1],
      ],
    });
  }
  return out;
}
export function plot(
  spec: any,
  width: number,
  height: number,
  palette: { text: string; muted: string; line: string; colors: string[] },
): Op[] {
  const ops: Op[] = [];
  const type = spec?.type || "line";
  const { categories, series } = chartData(spec);
  const { colors } = palette;
  const line = (points: number[], color: string, w = 1, fill?: string) =>
    ops.push({
      type: fill ? "polygon" : "line",
      points,
      color,
      width: w,
      fill,
    });
  const text = (
    x: number,
    y: number,
    text: string,
    color = palette.muted,
    size = 10,
  ) => ops.push({ type: "text", x, y, text, color, size });
  const rect = (x: number, y: number, w: number, h: number, color: string) =>
    ops.push({ type: "rect", x, y, w, h, color });
  const circle = (x: number, y: number, r: number, color: string) =>
    ops.push({ type: "circle", x, y, r, color });
  const left = 48,
    right = width - (type === "dual-axes" ? 48 : 16),
    top = 16,
    bottom = height - 34;
  if (type === "scatter") {
    const points = (Array.isArray(spec.data) ? spec.data : []).filter(
      (p: any) => numeric(p.x) && numeric(p.y ?? p.value),
    );
    const [xl, xh] = extent(points.map((p: any) => p.x)),
      [yl, yh] = extent(points.map((p: any) => p.y ?? p.value));
    for (let i = 0; i <= 4; i++) {
      const y = top + ((bottom - top) * i) / 4;
      line([left, y, right, y], palette.line, 0.6);
      text(0, y + 3, fmt(yh - ((yh - yl) * i) / 4));
      text(
        left + ((right - left) * i) / 4,
        bottom + 20,
        fmt(xl + ((xh - xl) * i) / 4),
      );
    }
    const groups: string[] = [];
    for (const p of points) {
      const group = p.group || "";
      if (!groups.includes(group)) groups.push(group);
      circle(
        left + ((p.x - xl) / (xh - xl)) * (right - left),
        bottom - (((p.y ?? p.value) - yl) / (yh - yl)) * (bottom - top),
        3,
        colors[groups.indexOf(group) % colors.length],
      );
    }
    return ops;
  }
  if (type === "box" || type === "boxplot") {
    const bs = boxes(spec);
    const [lo, hi] = extent(bs.flatMap((b) => b.values));
    const x = (v: number) => left + ((v - lo) / (hi - lo)) * (right - left);
    const step = (bottom - top) / Math.max(1, bs.length);
    bs.forEach((b, i) => {
      const y = top + (i + 0.5) * step;
      const [a, q1, med, q3, z] = b.values;
      const color = colors[i % colors.length];
      text(0, y + 4, b.name.slice(0, 7));
      line([x(a), y, x(z), y], color);
      line([x(a), y - 5, x(a), y + 5], color);
      line([x(z), y - 5, x(z), y + 5], color);
      rect(x(q1), y - 9, Math.max(1, x(q3) - x(q1)), 18, color + "55");
      line([x(med), y - 9, x(med), y + 9], color, 2);
    });
    for (let i = 0; i <= 4; i++)
      text(
        left + ((right - left) * i) / 4,
        bottom + 20,
        fmt(lo + ((hi - lo) * i) / 4),
      );
    return ops;
  }
  const values = series.flatMap((s) => s.values.filter(numeric));
  if (!values.length) {
    text(20, 70, "暂无可绘制数据，请查看原始数据");
    return ops;
  }
  if (type === "pie" || type === "donut") {
    const vals = series[0].values.map((v) => Math.max(0, v || 0));
    const sum = vals.reduce((a, b) => a + b, 0) || 1;
    let angle = -Math.PI / 2;
    const cx = width * 0.36,
      cy = height / 2,
      r = Math.min(height * 0.38, width * 0.25);
    vals.forEach((v, i) => {
      const end = angle + (v / sum) * Math.PI * 2,
        points = [cx, cy];
      for (let j = 0; j <= Math.max(2, Math.ceil((end - angle) * 20)); j++) {
        const a =
          angle +
          ((end - angle) * j) / Math.max(2, Math.ceil((end - angle) * 20));
        points.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      line(points, colors[i % colors.length], 0, colors[i % colors.length]);
      text(
        width * 0.68,
        top + 18 + i * 21,
        `${categories[i] || i + 1}  ${((v / sum) * 100).toFixed(1)}%`,
        colors[i % colors.length],
      );
      angle = end;
    });
    if (type === "donut") circle(cx, cy, r * 0.56, palette.line);
    return ops;
  }
  if (type === "radar") {
    const n = Math.max(categories.length, 3),
      cx = width / 2,
      cy = height / 2,
      r = Math.min(height * 0.32, width * 0.33),
      max = Math.max(...values, 1);
    const point = (i: number, v: number) => [
      cx + Math.cos(-Math.PI / 2 + (i / n) * Math.PI * 2) * r * v,
      cy + Math.sin(-Math.PI / 2 + (i / n) * Math.PI * 2) * r * v,
    ];
    for (let ring = 1; ring <= 4; ring++) {
      const points = Array.from({ length: n + 1 }, (_, i) =>
        point(i % n, ring / 4),
      ).flat();
      line(points, palette.line, 0.7);
    }
    categories.forEach((name, i) => {
      line([cx, cy, ...point(i, 1)], palette.line, 0.7);
      const [x, y] = point(i, 1.15);
      text(x - 15, y + 4, name.slice(0, 9));
    });
    series.forEach((s, i) => {
      const pts = Array.from({ length: n + 1 }, (_, j) =>
        point(j % n, (s.values[j % n] || 0) / max),
      ).flat();
      line(
        pts,
        colors[i % colors.length],
        1.6,
        colors[i % colors.length] + "22",
      );
    });
    return ops;
  }
  if (type === "treemap") {
    const vals = series[0].values.map((v) => Math.abs(v || 0)),
      total = vals.reduce((a, b) => a + b, 0) || 1;
    let x = 8;
    vals.forEach((v, i) => {
      const w = (v / total) * (width - 16);
      rect(x + 1, top, w - 2, bottom - top, colors[i % colors.length] + "88");
      if (w > 35) {
        text(
          x + 8,
          top + 24,
          (categories[i] || String(i + 1)).slice(0, Math.floor(w / 7)),
          palette.text,
        );
        text(
          x + 8,
          top + 44,
          `${((v / total) * 100).toFixed(1)}%`,
          palette.text,
        );
      }
      x += w;
    });
    return ops;
  }
  if (type === "funnel") {
    const vals = series[0].values.map((v) => Math.max(0, v || 0)),
      max = Math.max(...vals, 1),
      step = (bottom - top) / Math.max(1, vals.length);
    vals.forEach((v, i) => {
      const w = (v / max) * (right - left),
        x = (width - w) / 2,
        y = top + i * step;
      rect(x, y, w, Math.max(1, step - 3), colors[i % colors.length] + "aa");
      text(
        x + 8,
        y + step / 2 + 3,
        `${categories[i] || i + 1}: ${fmt(v)}`,
        palette.text,
      );
    });
    return ops;
  }
  if (type === "bar") {
    const [lo, hi] = extent(values, true);
    const zero = left + ((0 - lo) / (hi - lo)) * (right - left),
      step = (bottom - top) / categories.length,
      bh = (step * 0.65) / series.length;
    categories.forEach((cat, i) =>
      text(0, top + (i + 0.5) * step + 3, cat.slice(0, 7)),
    );
    series.forEach((s, si) =>
      s.values.forEach((v, i) => {
        if (v === null) return;
        const x = left + ((v - lo) / (hi - lo)) * (right - left);
        rect(
          Math.min(zero, x),
          top + i * step + si * bh + step * 0.16,
          Math.max(1, Math.abs(x - zero)),
          Math.max(1, bh - 2),
          colors[si % colors.length],
        );
      }),
    );
    return ops;
  }
  const dual = type === "dual-axes";
  const [globalLo, globalHi] = extent(
    values,
    ["column", "area", "histogram"].includes(type),
  );
  const count = Math.max(
    categories.length,
    ...series.map((s) => s.values.length),
  );
  const x = (i: number) => left + (i / Math.max(1, count - 1)) * (right - left);
  const [firstLo, firstHi] = dual
    ? extent(series[0].values.filter(numeric), series[0].kind === "column")
    : [globalLo, globalHi];
  for (let i = 0; i <= 4; i++) {
    const y = top + ((bottom - top) * i) / 4;
    line([left, y, right, y], palette.line, 0.6);
    text(0, y + 3, fmt(firstHi - ((firstHi - firstLo) * i) / 4));
  }
  categories.forEach((cat, i) => {
    if (i === 0 || i === count - 1 || i === Math.floor(count / 2))
      text(Math.min(right - 44, x(i)), bottom + 20, cat.slice(0, 12));
  });
  series.forEach((s, si) => {
    const isBar = ["column", "histogram"].includes(s.kind || type);
    const [lo, hi] = dual
      ? extent(s.values.filter(numeric), isBar)
      : [globalLo, globalHi];
    const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top),
      color = colors[si % colors.length];
    if (dual && si === 1)
      for (let i = 0; i <= 4; i++)
        text(
          right + 7,
          top + ((bottom - top) * i) / 4 + 3,
          fmt(hi - ((hi - lo) * i) / 4),
          color,
        );
    if (isBar) {
      const step = (right - left) / Math.max(1, count),
        bw = (step * 0.7) / (dual ? 1 : series.length),
        zero = y(Math.max(lo, Math.min(hi, 0)));
      s.values.forEach((v, i) => {
        if (v === null) return;
        const xx = dual ? x(i) - bw / 2 : left + i * step + si * bw;
        rect(
          xx,
          Math.min(y(v), zero),
          Math.max(1, bw - 1),
          Math.max(1, Math.abs(y(v) - zero)),
          color + (dual ? "66" : "cc"),
        );
      });
    } else {
      let points: number[] = [];
      const flush = () => {
        if (points.length < 2) return;
        if (type === "area") {
          const polygon = [
            points[0],
            bottom,
            ...points,
            points[points.length - 2],
            bottom,
          ];
          line(polygon, color, 0, color + "22");
        }
        line(points, color, 2);
        points = [];
      };
      s.values.forEach((v, i) => {
        if (v === null) {
          flush();
          return;
        }
        points.push(x(i), y(v));
      });
      flush();
    }
  });
  return ops;
}
export function drawPlot(
  ctx: any,
  spec: any,
  width: number,
  height: number,
  palette: Parameters<typeof plot>[3],
) {
  for (const op of plot(spec, width, height, palette)) {
    if (op.type === "rect") {
      ctx.fillStyle = op.color;
      ctx.fillRect(op.x, op.y, op.w, op.h);
    } else if (op.type === "text") {
      ctx.fillStyle = op.color;
      ctx.font = `${op.size || 10}px sans-serif`;
      ctx.fillText(op.text, op.x, op.y);
    } else if (op.type === "circle") {
      ctx.fillStyle = op.color;
      ctx.beginPath();
      ctx.arc(op.x, op.y, op.r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(op.points[0], op.points[1]);
      for (let i = 2; i < op.points.length; i += 2)
        ctx.lineTo(op.points[i], op.points[i + 1]);
      if (op.type === "polygon") {
        ctx.closePath();
        ctx.fillStyle = op.fill || op.color;
        ctx.fill();
      }
      if (op.width) {
        ctx.strokeStyle = op.color;
        ctx.lineWidth = op.width;
        ctx.lineJoin = "round";
        ctx.stroke();
      }
    }
  }
}
const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
export function svgPlot(
  spec: any,
  width: number,
  height: number,
  palette: Parameters<typeof plot>[3],
) {
  const parts = plot(spec, width, height, palette).map((op) => {
    if (op.type === "text")
      return `<text x="${op.x}" y="${op.y}" fill="${op.color}" font-size="${op.size || 10}" font-family="sans-serif">${escape(op.text)}</text>`;
    if (op.type === "rect")
      return `<rect x="${op.x}" y="${op.y}" width="${op.w}" height="${op.h}" fill="${op.color}"/>`;
    if (op.type === "circle")
      return `<circle cx="${op.x}" cy="${op.y}" r="${op.r}" fill="${op.color}"/>`;
    return `<${op.type === "polygon" ? "polygon" : "polyline"} points="${op.points.join(" ")}" fill="${op.fill || "none"}" stroke="${op.color}" stroke-width="${op.width || 0}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join("")}</svg>`;
}
