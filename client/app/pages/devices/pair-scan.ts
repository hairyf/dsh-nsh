import { PairScan } from "dsh-native";
import { Camera } from "nsh-extra";

export type PairScanResult =
  | { status: "ok"; value: string }
  | { status: "cancelled" | "denied" | "unavailable" | "invalid" | "failed" };

let scanning = false;

/** Return only the decoded text. Pair-link validation belongs to the connection form. */
export async function scanPairCode(): Promise<PairScanResult> {
  if (scanning) return { status: "cancelled" };
  scanning = true;
  try {
    if (!(await Camera.available())) return { status: "unavailable" };
    // NSH removes the temporary camera file and returns a resized, in-memory JPEG.
    const photo = await Camera.takePhoto({ maxDimension: 1600, quality: 0.9 });
    if (!photo) return { status: "cancelled" };
    if (!photo.file.size || photo.file.size > 4 * 1024 * 1024) return { status: "invalid" };
    const value = await PairScan.decode(await photo.file.bytes());
    return value ? { status: "ok", value } : { status: "invalid" };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "EACCES") return { status: "denied" };
    if (code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") return { status: "unavailable" };
    return { status: "failed" };
  } finally {
    scanning = false;
  }
}
