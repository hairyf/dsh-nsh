import type { CanvasRenderingContext2D, CanvasPaint } from "nsh";
import type { Rig } from "./rig.js";
import type { Frame } from "./stage.js";

export declare function shapesOf(rig: Rig, frame: Frame, scratch?: Record<string, unknown>): {
  body: Float32Array[];
  eyes: Float32Array[];
  accent?: { kind: string } | null;
};
export declare function drawShapes(ctx: CanvasRenderingContext2D, shapes: ReturnType<typeof shapesOf>, ink: CanvasPaint, confetti?: string[]): void;
