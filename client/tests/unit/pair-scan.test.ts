import { beforeEach, expect, mock, test } from "bun:test";

const nextFrame = mock(async (): Promise<{ preview?: string; value?: string }> => ({
  value: " raw QR text ",
}));
const close = mock(async () => {});
mock.module("dsh-native", () => ({
  PairScan: class {
    nextFrame = nextFrame;
    close = close;
  },
}));
const { scanPairCode } = await import("../../app/pages/devices/pair-scan.ts");

beforeEach(() => {
  nextFrame.mockClear();
  close.mockClear();
});

test("shows live frames until one pairing code arrives and releases the camera", async () => {
  const frames: string[] = [];
  nextFrame
    .mockResolvedValueOnce({ preview: "first" })
    .mockResolvedValueOnce({ preview: "second" });
  expect(
    await scanPairCode(
      (src) => frames.push(src),
      () => false,
      () => true,
    ),
  ).toEqual({ status: "ok", value: " raw QR text " });
  expect(frames).toEqual(["first", "second"]);
  expect(close).toHaveBeenCalledTimes(1);
});

test("dismissal ignores a code arriving in flight, then permits another scan", async () => {
  let cancelled = false;
  const first = scanPairCode(
    () => {},
    () => cancelled,
    () => true,
  );
  await Promise.resolve();
  cancelled = true;
  const second = scanPairCode(
    () => {},
    () => false,
    () => true,
  );
  expect(await first).toEqual({ status: "cancelled" });
  expect((await second).status).toBe("ok");
  expect(close).toHaveBeenCalledTimes(2);
});

test("camera failures close the stream and never disclose raw errors", async () => {
  for (const [code, status] of [
    ["ERR_CAMERA_PERMISSION_DENIED", "denied"],
    ["ERR_CAMERA_PERMISSION_PERMANENTLY_DENIED", "denied"],
    ["ERR_CAMERA_NOT_AVAILABLE", "unavailable"],
    ["private details", "failed"],
  ]) {
    nextFrame.mockRejectedValueOnce({ code });
    expect(
      await scanPairCode(
        () => {},
        () => false,
        () => true,
      ),
    ).toEqual({ status });
  }
  expect(close).toHaveBeenCalledTimes(4);
});

test("unrelated codes keep the viewfinder open until a valid pairing link arrives", async () => {
  const seen: string[] = [];
  nextFrame.mockResolvedValueOnce({ value: "https://example.org/", preview: "live" });
  nextFrame.mockResolvedValueOnce({ value: "dnsh://pair?valid" });
  const result = await scanPairCode(
    (src) => seen.push(src),
    () => false,
    (value) => value === "dnsh://pair?valid",
  );
  expect(result).toEqual({ status: "ok", value: "dnsh://pair?valid" });
  expect(seen).toEqual(["live"]);
  expect(close).toHaveBeenCalledTimes(1);
});
