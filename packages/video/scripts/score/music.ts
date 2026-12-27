// Interline · B-flat major, 120 BPM. The four-note mark is F – B♭ – A – D.
import {
  desktopStart,
  durationInFrames,
  endStart,
  fps,
  metricsStart,
  teamStart,
  terminalStart,
} from "../../src/timeline";
import { kit } from "./rhythm";
import { rate } from "./synth";

const beat = 60 / 120;
const { sin, exp, tanh } = Math;
const speed = (pitch: number) => 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12);

function fade(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

export function interline(seconds: number) {
  const desktop = desktopStart / fps;
  const metrics = metricsStart / fps;
  const prompt = terminalStart / fps;
  const team = seconds - (durationInFrames - teamStart) / fps;
  const close = seconds - (durationInFrames - endStart) / fps;
  if (!(team > prompt && seconds < 30)) throw new Error("Expected a full film under 30 seconds");
  const frames = Math.round(rate * seconds);
  const low = new Float32Array(frames);
  const duck = new Float32Array(frames);
  const lead = new Float32Array(frames);
  const cloud = new Float32Array(2 * frames);
  const mix = new Float32Array(2 * frames);
  const { kick, rim, tick } = kit(mix, duck);

  // A breath-driven reed. The upper edge follows the pressure curve rather
  // than striking with the fundamental. Short pairs lead into longer vowels.
  function reed(at: number, note: number, length: number, gain: number) {
    const first = Math.round(at * rate);
    const omega = speed(note);
    for (let i = 0; i < Math.round(rate * length); i++) {
      const t = i / rate;
      const p = omega * t + 0.083 * sin(29 * t) * fade(t / 0.26);
      const pressure = fade(t / 0.026) * fade((length - t) / Math.min(0.24, length * 0.45));
      const colour = 0.28 * sin(2 * p - 0.46) + 0.33 * sin(3 * p + 0.22) + 0.095 * sin(5 * p);
      const tone = sin(p) + pressure * colour * (0.28 + 0.72 * exp(-5.9 * t));
      lead[first + i] += gain * pressure * (0.44 + 0.56 * exp(-3.4 * t)) * tone;
    }
  }

  // Bowed voicings share a stable middle. A pair of detuned upper partials
  // opens out to the edges through the course of each chord.
  function wash(at: number, end: number, notes: number[], gain: number, rise: number) {
    const first = Math.round(at * rate);
    for (const [n, note] of notes.entries()) {
      const omega = speed(note);
      const drift = (n % 2 ? -1 : 1) * (1.18 + 0.25 * n);
      for (let i = 0; i < Math.round((end - at) * rate); i++) {
        const t = i / rate;
        const p = omega * t + 1.64 * n;
        const bloom = fade(t / rise);
        const env = gain * bloom * fade((end - at - t) / 0.57);
        const core = 0.78 * sin(p) + 0.18 * sin(p * 2 + 0.33) + 0.085 * sin(p * 4);
        const edge = (0.1 + 0.19 * bloom) * sin(drift * t + n * 0.73) * sin(2 * p + 1.57);
        cloud[2 * (first + i)] += env * (core + edge);
        cloud[2 * (first + i) + 1] += env * (core - edge);
      }
    }
  }

  // Muted finger bass. The lower octave sustains; the short upper octave
  // articulates the rests between offbeat notes, without another instrument.
  function bass(at: number, pitch: number, length: number, level: number) {
    const first = Math.round(at * rate);
    const omega = speed(pitch);
    for (let i = 0; i < Math.round(rate * length); i++) {
      const t = i / rate;
      const p = omega * t;
      const pick = 0.48 * sin(2 * p + 0.32) + 0.26 * sin(3 * p) + 0.15 * sin(5 * p);
      const body = tanh(1.45 * (sin(p) + (0.37 + 0.63 * exp(-8 * t)) * pick));
      const env = fade(t / 0.01) * fade((length - t) / Math.min(0.085, length * 0.42));
      low[first + i] += level * body * env * (0.53 + 0.47 * exp(-3.2 * t));
    }
  }

  // The mark has two short steps and a held answer. When the team appears
  // the last note lifts one octave instead of dropping back into the chord.
  function mark(at: number, gain: number, lift = false) {
    reed(at, 65, 0.32, gain * 0.88);
    reed(at + 0.75 * beat, 70, 0.33, gain);
    reed(at + 1.5 * beat, 69, 0.65, gain * 0.86);
    reed(at + 3 * beat, lift ? 74 : 62, 0.74, gain * (lift ? 0.74 : 0.92));
  }

  // Each section is written on its own grid of sixteenths. The soft snare
  // lands just behind the beat; there are no fills over the shot boundaries.
  function groove(at: number, level: number, kicks: number[], rims: number[], ticks: number[]) {
    const time = (n: number) => at + (n * beat) / 4 + (n % 2 ? 0.012 : 0);
    for (const n of kicks) kick(time(n), level * (n % 8 === 0 ? 0.47 : 0.359));
    for (const n of rims) rim(time(n), level * 0.236);
    for (const n of ticks) tick(time(n), level * 0.121);
  }

  // The aperture and picker follow the opening, not the end of the desktop.
  // Extra request frames belong between the selection and the file reveal.
  const choose = (desktopStart + 3) / fps;
  const request = choose + 4 * beat;
  const full = metrics - 66 / fps;
  mark(0, 0.179);
  bass(0, 34, desktop - 0.22, 0.15);
  wash(0, choose + 0.23, [53, 57, 60, 62], 0.067, 1.41);
  kick(0, 0.287);
  rim(choose - beat, 0.112);

  // E-flat major ninth → G minor seventh. The selection breathes over a
  // broken first bar; a short pickup hands it to the full desktop.
  wash(choose - 0.24, choose + 2.23, [50, 55, 62, 65], 0.074, 0.59);
  wash(request - 0.27, request + 1.89, [50, 53, 58, 62], 0.053, 0.71);
  bass(choose, 39, 0.7, 0.21);
  bass(choose + 0.875, 34, 0.33, 0.167);
  bass(choose + 1.5, 39, 0.37, 0.193);
  bass(request, 31, 1.29, 0.151);
  groove(choose, 0.91, [0, 7, 10, 16], [4, 12], [6, 14]);
  reed(choose + 0.5, 67, 0.74, 0.14);
  reed(choose + 1.375, 65, 0.38, 0.119);
  reed(choose + 1.875, 62, 0.49, 0.133);

  // Keep the kit out of the task entry. A muted bass pickup opens the
  // workspace, leaving the full downbeat for the document itself.
  const workspace = full - 2 * beat;
  wash(request + 1.31, full + 0.21, [48, 53, 58], 0.059, 0.48);
  bass(workspace, 36, 0.43, 0.174);
  bass(full - beat, 41, 0.39, 0.185);
  groove(workspace, 0.68, [0], [4], []);
  wash(full - 0.27, metrics + 0.24, [48, 53, 58, 62], 0.086, 0.5);
  mark(full, 0.176);
  bass(full, 34, 0.71, 0.225);
  bass(full + 0.75, 41, 0.43, 0.184);
  bass(full + 1.375, 34, 0.44, 0.207);
  groove(full, 1.08, [0, 6, 8, 13], [4, 12], [2, 7, 10, 14]);

  // Three columns arrive at 0, 19 and 43 frames. Keep one chord rising
  // across the figures, spelling out a response in the bass underneath.
  wash(metrics - 0.18, metrics + 2.6, [48, 55, 58, 62], 0.088, 1.16);
  wash(metrics + 2.06, prompt + 0.14, [48, 53, 57, 62], 0.069, 0.81);
  bass(metrics, 36, 0.55, 0.209);
  bass(metrics + 1.25 * beat, 39, 0.61, 0.204);
  bass(metrics + 3 * beat, 43, 0.81, 0.187);
  bass(metrics + 5 * beat, 41, 0.92, 0.188);
  groove(metrics, 0.95, [0, 5, 12, 19, 24], [8, 20], [3, 10, 16, 22]);
  reed(metrics + 2.5, 60, 0.84, 0.138);

  // Leave the command and question to their own switches. Two quiet held
  // colours bridge any edit length without repeating a loop or retiming it.
  const arrive = close - 8 * beat;
  const reply = arrive - 8 * beat;
  const turn = (prompt + reply) / 2;
  wash(prompt - 0.3, turn + 0.31, [50, 53, 58], 0.044, 0.54);
  wash(turn - 0.29, reply + 0.26, [50, 55, 58], 0.046, 0.67);
  bass(prompt, 31, 1.63, 0.107);
  bass(turn, 39, 1.65, 0.098);
  wash(reply - 0.3, arrive + 0.27, [48, 55, 58, 65], 0.065, 1.67);
  bass(reply, 36, 0.89, 0.166);
  bass(reply + 1.25, 36, 0.39, 0.142);
  bass(reply + 2, 41, 0.91, 0.185);
  bass(reply + 3.25, 41, 0.32, 0.151);
  groove(reply, 0.64, [0, 10, 16, 22], [4, 12, 20, 28], [14, 26]);

  // The first beat follows the diagonal wipe, the next bar the pullback.
  // Stop the kit before the signature so only the resolved chord rings out.
  wash(team - 0.11, arrive + 2.22, [50, 53, 58, 62], 0.089, 0.67);
  wash(arrive + 1.72, close, [50, 55, 58, 65], 0.09, 0.78);
  mark(arrive, 0.183, true);
  reed(arrive + 2.5, 72, 0.43, 0.133);
  reed(arrive + 3, 70, 0.62, 0.151);
  bass(arrive, 31, 0.63, 0.231);
  bass(arrive + 0.75, 38, 0.42, 0.183);
  bass(arrive + 1.38, 41, 0.41, 0.192);
  bass(arrive + 2, 39, 0.83, 0.218);
  bass(arrive + 3, 41, 0.62, 0.194);
  groove(arrive, 1.05, [0, 6, 11, 16, 19, 24], [4, 12, 20, 28], [2, 9, 14, 18, 23]);

  const decay = seconds - close - 0.1;
  for (const note of [46, 53, 60, 62, 70]) {
    reed(close, note, decay, note === 46 ? 0.181 : 0.107);
  }
  bass(close, 34, 0.68, 0.163);

  // Narrow the low end, allow only the reed into the room. Unequal tap
  // lengths diffuse tails without tempo echoes.
  const lines = [1289, 1913, 2341, 3067].map((n) => new Float32Array(n));
  for (let i = 0; i < frames; i++) {
    for (const [k, line] of lines.entries()) {
      const pos = i % line.length;
      const delayed = line[pos];
      line[pos] = lead[i] + 0.5 * delayed;
      cloud[2 * i + (k % 2)] += 0.12 * delayed;
    }
    const sub = low[i] * (1 - 1.54 * duck[i]);
    const tail = fade((frames - i - 0.052 * rate) / (rate * 0.41));
    for (let side = 0; side < 2; side++) {
      const j = 2 * i + side;
      const tone = lead[i] + sub + cloud[j] * (1 - 0.51 * duck[i]);
      const sum = 1.19 * tail * (mix[j] + tone);
      mix[j] = 0.72 * tanh(sum / 0.72);
    }
  }
  return mix;
}
