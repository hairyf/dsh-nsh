import { PairScan } from "dsh-native";

export type PairScanResult =
  | { status: "ok"; value: string }
  | { status: "cancelled" | "denied" | "unavailable" | "failed" };

// A new page must wait for the previous camera to release its capture session.
let released = Promise.resolve();
export function scanPairCode(
  preview: (src: string) => void,
  cancelled: () => boolean,
  accept: (value: string) => boolean,
): Promise<PairScanResult> {
  const next = released.then(() => readCode(preview, cancelled, accept));
  released = next.then(
    () => {},
    () => {},
  );
  return next;
}

async function readCode(
  preview: (src: string) => void,
  cancelled: () => boolean,
  accept: (value: string) => boolean,
): Promise<PairScanResult> {
  if (cancelled()) return { status: "cancelled" };
  const camera = new PairScan();
  try {
    while (!cancelled()) {
      const frame = await camera.nextFrame();
      if (cancelled()) break;
      if (frame.value && accept(frame.value)) return { status: "ok", value: frame.value };
      if (frame.preview) preview(frame.preview);
    }
    return { status: "cancelled" };
  } catch (error) {
    if (cancelled()) return { status: "cancelled" };
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code.startsWith("ERR_CAMERA_PERMISSION_")) return { status: "denied" };
    if (code === "ERR_CAMERA_NOT_AVAILABLE") return { status: "unavailable" };
    return { status: "failed" };
  } finally {
    await camera.close().catch(() => {});
  }
}
