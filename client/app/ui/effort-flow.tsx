/* Adapted from undsh/dsh-unified-model 2355bf5, pixel-flow.ts.
MIT License

Copyright (c) 2025-PRESENT dsh-tauri-desk
Copyright (c) 2026 AveritA (dsh-yet-another-slider-thingy)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { Canvas, effect, lifecycle, reduceMotion, signal } from "nsh";
import { alpha, colors } from "../../components/gallery-ui";

const FRAME_MS = 1000 / 30;
const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  (value) => value / 16 - 0.5,
);
const ALPHA_STEPS = [0, 0.12, 0.3, 0.62, 0.92] as const;
const ALPHA_LEVELS = ALPHA_STEPS.length - 1;
const SCALE_X = 26;
const SCALE_Y = 9;
const WARP_AMOUNT = 0.55;
const FBM_OCTAVES = 4;
const CONTRAST = 1.15;

function hash2d(x: number, y: number, seed: number): number {
  let h = x * 374_761_393 + y * 668_265_263 + seed * 1_274_126_177;
  h = (h ^ (h >>> 13)) * 1_274_126_177;
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const a = hash2d(ix, iy, seed);
  const b = hash2d(ix + 1, iy, seed);
  const c = hash2d(ix, iy + 1, seed);
  const d = hash2d(ix + 1, iy + 1, seed);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

function fbm(x: number, y: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(x * freq, y * freq, seed + i * 17) * amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum;
}

// The two rows of 3-point cells share a fixed spatial warp. Cache it per
// rail and update only the moving field when the slider is visible.
export function EffortFlow(p: { power: number }) {
  const seconds = signal(0);
  const warped: { x: number; y: number }[] = [];
  effect(() => {
    if (reduceMotion() || lifecycle() !== "active") return;
    let last = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.min(0.1, (now - last) / 1000);
      last = now;
      seconds.update((t) => t + elapsed * (0.35 + 1.65 * p.power));
    }, FRAME_MS);
    return () => clearInterval(timer);
  });
  return (
    <Canvas
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: "100%",
        height: 6,
        pointerEvents: "none",
        opacity: 0.18 + 0.82 * p.power,
      }}
      draw={(ctx, { width }) => {
        const time = reduceMotion() ? 0 : seconds();
        const shades = ALPHA_STEPS.map((opacity) => alpha(colors.onAccent, opacity * 0.7));
        for (let x = 0; x < Math.ceil(width / 3); x++) {
          for (let y = 0; y < 2; y++) {
            const i = x * 2 + y;
            if (!warped[i]) {
              const nx = x / SCALE_X,
                ny = y / SCALE_Y;
              const wx = nx + (fbm(nx * 1.1 + 3.1, ny * 1.1, 2, 11) - 0.5) * WARP_AMOUNT * 2;
              const wy = ny + (fbm(nx * 1.1, ny * 1.1 + 7.7, 2, 23) - 0.5) * WARP_AMOUNT * 2;
              warped[i] = { x: wx, y: wy };
            }
            const point = warped[i];
            const noise = fbm(point.x + time * 0.12, point.y - time * 0.05, FBM_OCTAVES, 5);
            const density = Math.min(1, Math.max(0, (noise - 0.32) * CONTRAST * 2.4));
            const index = Math.max(
              0,
              Math.floor(density * ALPHA_LEVELS + BAYER_4X4[y * 4 + (x & 3)]),
            );
            if (!index) continue;
            ctx.fillStyle = shades[index];
            ctx.fillRect(x * 3, y * 3, 3, 3);
          }
        }
      }}
    />
  );
}
