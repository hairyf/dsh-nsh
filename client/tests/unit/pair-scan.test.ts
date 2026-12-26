import { beforeEach, expect, mock, test } from "bun:test";

const file = new File([new Uint8Array([1, 2, 3])], "photo.jpg", { type: "image/jpeg" });
const available = mock(async () => true);
const takePhoto = mock(async (): Promise<{ file: Blob } | null> => ({ file }));
const decode = mock(async (_bytes: Uint8Array): Promise<string | null> => " raw QR text ");
mock.module("nsh-extra", () => ({ Camera: { available, takePhoto } }));
mock.module("dsh-native", () => ({ PairScan: { decode } }));
const { scanPairCode } = await import("../../app/pages/devices/pair-scan.ts");

beforeEach(() => {
  available.mockClear();
  takePhoto.mockClear();
  decode.mockClear();
});

test("passes only the bounded JPEG to the native decoder and returns unmodified text", async () => {
  expect(await scanPairCode()).toEqual({ status: "ok", value: " raw QR text " });
  expect(takePhoto).toHaveBeenCalledWith({ maxDimension: 1600, quality: 0.9 });
  expect(decode).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]));
});

test("unavailable camera never opens; cancellation and refused permission never decode", async () => {
  available.mockResolvedValueOnce(false);
  expect(await scanPairCode()).toEqual({ status: "unavailable" });
  expect(takePhoto).not.toHaveBeenCalled();
  takePhoto.mockResolvedValueOnce(null);
  expect(await scanPairCode()).toEqual({ status: "cancelled" });
  takePhoto.mockRejectedValueOnce({ code: "EACCES" });
  expect(await scanPairCode()).toEqual({ status: "denied" });
  takePhoto.mockRejectedValueOnce({ code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM" });
  expect(await scanPairCode()).toEqual({ status: "unavailable" });
  expect(decode).not.toHaveBeenCalled();
});

test("oversize photos are refused before reading; decoder errors never disclose details", async () => {
  takePhoto.mockResolvedValueOnce({ file: new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]) });
  expect(await scanPairCode()).toEqual({ status: "invalid" });
  expect(decode).not.toHaveBeenCalled();
  decode.mockResolvedValueOnce(null);
  expect(await scanPairCode()).toEqual({ status: "invalid" });
  decode.mockRejectedValueOnce(new Error("private input"));
  expect(await scanPairCode()).toEqual({ status: "failed" });
});

test("duplicate taps do not launch another camera, and a retry works", async () => {
  const first = scanPairCode();
  expect(await scanPairCode()).toEqual({ status: "cancelled" });
  expect((await first).status).toBe("ok");
  expect(takePhoto).toHaveBeenCalledTimes(1);
  expect((await scanPairCode()).status).toBe("ok");
});
