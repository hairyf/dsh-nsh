import type { ReadingPlan, Segment } from "./contracts";
import { speechWavs } from "./voice-media";

type Clip = { play(): void; stop(): void; dispose(): void; duration: number };
export interface ReaderPort {
  playing?(value: boolean): void;
  available(): Promise<boolean>;
  plan(): Promise<ReadingPlan>;
  fetch(segment: Segment, plan: ReadingPlan): Promise<string[]>;
  cancel(): void;
  load(bytes: Uint8Array): Promise<Clip>;
}

// Each run owns its own cancellation scope, including async native loads.
export function reading(port: ReaderPort) {
  let stopped = false;
  let finish: (() => void) | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    finish?.();
    port.cancel();
  }
  async function run() {
    if (!await port.available()) throw Error("Audio unavailable");
    if (stopped) return;
    const plan = await port.plan();
    if (stopped) return;
    if (!plan.segments.length) throw Error("No readable text");
    for (const segment of plan.segments) {
      const frames = await port.fetch(segment, plan);
      if (stopped) return;
      for (const bytes of speechWavs(frames, plan.sampleRate)) {
        const sound = await port.load(bytes);
        if (stopped) { sound.dispose(); return; }
        await new Promise<void>((resolve, reject) => {
          let timer: number;
          finish = () => {
            finish = undefined;
            clearTimeout(timer);
            port.playing?.(false);
            if (stopped) sound.stop();
            sound.dispose();
            resolve();
          };
          try {
            sound.play();
            port.playing?.(true);
            timer = setTimeout(finish, Math.ceil(sound.duration * 1000));
          } catch (error) {
            finish = undefined;
            sound.dispose();
            reject(error);
          }
        });
        if (stopped) return;
      }
    }
  }
  return { run, stop };
}
