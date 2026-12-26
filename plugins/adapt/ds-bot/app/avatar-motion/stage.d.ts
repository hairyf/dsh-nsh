export declare const DOZE_MS: number;
export declare const MARGIN: number;
export declare const FLAT_ORIGIN: string;
export declare const CONFETTI_INKS: string[];
export type Frame = {
  x: number;
  y: number;
  sq: number;
  scale: number;
  yaw: number;
  pitch: number;
  roll: number;
  face: unknown[];
  closed: number[];
};
export declare function flatPose(frame: Frame): { x: number; y: number; roll: number; sx: number; sy: number };
