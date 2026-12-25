import type { ViewerBytes } from "../../../shared/contracts/image-viewer";
import { IMAGE_LIMIT } from "../../../shared/prompt-images";

export const levels = [0, 1, 2, 4, 8] as const;
export type Size = { width: number; height: number };
export const initialView = { level: 0, x: 0, y: 0 };
type Inspection = typeof initialView;

// Keep the center in source pixels across zoom steps and viewport changes.
export function geometry(view: Inspection, source: Size, port: Size) {
  const zoom = levels[view.level];
  const scale = zoom || Math.min(port.width / source.width, port.height / source.height);
  function axis(size: number, extent: number, offset: number) {
    const limit = Math.max(0, (size - extent / scale) / 2);
    const center = Math.max(-limit, Math.min(limit, offset));
    return { center, start: (extent - size * scale) / 2 - center * scale };
  }
  const x = axis(source.width, port.width, view.x);
  const y = axis(source.height, port.height, view.y);
  return { scale, x: x.center, y: y.center, style: { left: x.start, top: y.start,
    width: source.width * scale, height: source.height * scale } };
}

export function inspect(view: Inspection, source: Size, port: Size, level: number, dx = 0, dy = 0) {
  if (level <= 0) return initialView;
  level = Math.min(level, levels.length - 1);
  const current = geometry(view, source, port);
  const { x, y } = geometry({ level, x: current.x + dx * port.width / current.scale / 4,
    y: current.y + dy * port.height / current.scale / 4 }, source, port);
  return { level, x, y };
}

// Never send attachment metadata, names, paths or arbitrary URLs to the viewer.
// The native endpoint independently checks the bytes and decodes the image.
export function viewerBytes(src: string): ViewerBytes | null {
  const prefix = /^data:(image\/(?:png|jpeg|gif|webp));base64,/.exec(src);
  if (!prefix) return null;
  const data = src.slice(prefix[0].length);
  if (!data || data.length % 4 || data.length > Math.ceil(IMAGE_LIMIT / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  return { mediaType: prefix[1], data };
}
