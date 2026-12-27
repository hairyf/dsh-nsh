import { rate } from "./synth";

const { exp, sin } = Math;
const tau = Math.PI * 2;

// A short, front-heavy kit. Shape the membrane in two stages: the beater
// falls away in 10 ms, leaving a small octave that survives on a phone.
export function kit(bus: Float32Array, duck: Float32Array) {
  let state = 391;
  function noise() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  }

  function kick(at: number, level: number) {
    const start = Math.round(at * rate);
    for (let i = 0; i < rate * 0.33; i++) {
      const t = i / rate;
      const p = tau * (58.27 * t + 1.54 * (1 - exp(-65 * t)) + 0.47 * (1 - exp(-530 * t)));
      const body = 0.78 * sin(p) + 0.32 * sin(2 * p) + 0.14 * sin(3 * p + 0.4);
      const head = 0.43 * sin(4 * p) + 0.21 * noise();
      const env = (1 - exp(-2900 * t)) * Math.min(1, (0.33 - t) / 0.035);
      const hit = level * env * (body * exp(-12.2 * t) + head * exp(-190 * t));
      const j = start + i;
      bus[2 * j] += hit;
      bus[2 * j + 1] += hit;
      duck[j] = Math.max(duck[j], level * env * exp(-12 * t));
    }
  }

  // One centre strike, two independent wire tails, no clap repeats.
  function rim(at: number, level: number) {
    const start = Math.round(rate * (at + 0.006));
    for (const side of [0, 1]) {
      let edge = 0;
      let wire = 0;
      for (let i = 0; i < rate * 0.21; i++) {
        const t = i / rate;
        edge += 0.72 * (noise() - edge);
        wire += 0.26 * (edge - wire);
        const p = tau * (205 * t + 0.31 * (1 - exp(-136 * t)));
        const wood = 0.57 * sin(p) + 0.29 * sin(p * 1.74);
        const skin = wood * exp(-49 * t) + 1.52 * (edge - wire) * exp(-27 * t);
        const env = (1 - exp(-2200 * t)) * Math.min(1, (0.21 - t) / 0.025);
        bus[2 * (start + i) + side] += level * env * skin;
      }
    }
  }

  function tick(at: number, level: number) {
    const start = Math.round(rate * at);
    let low = 0;
    for (let i = 0; i < rate * 0.075; i++) {
      const t = i / rate;
      const v = noise();
      low += 0.57 * (v - low);
      const tap = level * (v - low) * (1 - exp(-1190 * t)) * exp(-85 * t);
      bus[2 * (start + i)] += 0.67 * tap;
      bus[2 * (start + i) + 1] += tap;
    }
  }
  return { kick, rim, tick };
}
