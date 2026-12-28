import { useLayoutEffect, useRef } from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { drawField } from "./particle-field";

/** Transparent, six-second film loop or one full banner cycle. Safe to seek or render out of order. */
export const Particles = ({ flowing = false }: { flowing?: boolean } = {}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const cycle = flowing ? durationInFrames : 6 * fps;
  const frame = useCurrentFrame();

  useLayoutEffect(() => {
    const context = canvas.current!.getContext("2d")!;
    const pixels = context.createImageData(width, height);
    drawField(pixels, (frame % cycle) / cycle, flowing);
    context.putImageData(pixels, 0, 0);
  }, [width, height, cycle, frame, flowing]);

  return (
    <canvas
      aria-hidden
      ref={canvas}
      width={width}
      height={height}
      style={{ position: "absolute", inset: 0 }}
    />
  );
};
