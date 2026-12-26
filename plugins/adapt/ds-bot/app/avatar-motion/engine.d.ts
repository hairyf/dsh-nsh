import type { Engine, MotionSettings } from "./clock";

export declare const Avatar: new (options: MotionSettings & {
  seed: number;
  size: number;
  live: boolean;
  state: string;
}) => Engine;
