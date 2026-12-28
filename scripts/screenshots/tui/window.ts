// Private worker, run by capture() in a fresh cmd.exe tab, not on import.
import { dlopen, toArrayBuffer, type Pointer } from "bun:ffi";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { replay } from "./replay";

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

function win32() {
  const user = dlopen("user32.dll", {
    SetThreadDpiAwarenessContext: { args: ["i64"], returns: "ptr" },
    FindWindowW: { args: ["ptr", "ptr"], returns: "ptr" },
    GetWindowTextW: { args: ["ptr", "ptr", "i32"], returns: "i32" },
    GetWindowRect: { args: ["ptr", "ptr"], returns: "i32" },
    PrintWindow: { args: ["ptr", "ptr", "u32"], returns: "i32" },
  }).symbols;
  const gdi = dlopen("gdi32.dll", {
    CreateCompatibleDC: { args: ["ptr"], returns: "ptr" },
    CreateDIBSection: { args: ["ptr", "ptr", "u32", "ptr", "ptr", "u32"], returns: "ptr" },
    SelectObject: { args: ["ptr", "ptr"], returns: "ptr" },
    DeleteObject: { args: ["ptr"], returns: "i32" },
    DeleteDC: { args: ["ptr"], returns: "i32" },
    GdiFlush: { args: [], returns: "i32" },
  }).symbols;
  const dwm = dlopen("dwmapi.dll", {
    DwmGetWindowAttribute: { args: ["ptr", "u32", "ptr", "u32"], returns: "i32" },
  }).symbols;
  return { ...user, ...gdi, ...dwm };
}

// Print only the identified HWND to a memory DC. Never sample the desktop.
function snapshot(api: ReturnType<typeof win32>, hwnd: Pointer) {
  const title = Buffer.alloc(512);
  const len = api.GetWindowTextW(hwnd, title, 256);
  if (title.toString("utf16le", 0, len * 2) !== "dsh-nsh")
    throw new Error("Demo window title changed");
  const rect = new Int32Array(4);
  const bounds = new Int32Array(4);
  // DWMWA_EXTENDED_FRAME_BOUNDS excludes invisible resize borders.
  if (!api.GetWindowRect(hwnd, rect) || api.DwmGetWindowAttribute(hwnd, 9, bounds, 16) !== 0) {
    throw new Error("Cannot measure Windows Terminal");
  }
  const width = rect[2] - rect[0],
    height = rect[3] - rect[1];
  if (width <= 0 || height <= 0 || width * height > 32_000_000)
    throw new Error("Invalid terminal size");
  // BITMAPINFOHEADER: top-down BGRA, 1 plane, 32 bits per pixel.
  const info = new Int32Array([40, width, -height, 0x200001, 0, 0, 0, 0, 0, 0]);
  const bits = new BigUint64Array(1);
  const dc = api.CreateCompatibleDC(null);
  if (!dc) throw new Error("Cannot create memory DC");
  const bitmap = api.CreateDIBSection(dc, info, 0, bits, null, 0);
  const previous = bitmap && api.SelectObject(dc, bitmap);
  try {
    if (!previous || !bits[0] || !api.PrintWindow(hwnd, dc, 2) || !api.GdiFlush()) {
      throw new Error("Windows Terminal PrintWindow failed");
    }
    const pixels = Buffer.from(toArrayBuffer(Number(bits[0]) as Pointer, 0, width * height * 4));
    // Copy before releasing the DIB, converting BGRA to RGBA for sharp.
    const rgba = Buffer.allocUnsafe(pixels.length);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = pixels[i + 2];
      rgba[i + 1] = pixels[i + 1];
      rgba[i + 2] = pixels[i];
      rgba[i + 3] = pixels[i + 3];
    }
    return sharp(rgba, { raw: { width, height, channels: 4 } }).extract({
      left: bounds[0] - rect[0],
      top: bounds[1] - rect[1],
      width: bounds[2] - bounds[0],
      height: bounds[3] - bounds[1],
    });
  } finally {
    if (previous) api.SelectObject(dc, previous);
    if (bitmap) api.DeleteObject(bitmap);
    api.DeleteDC(dc);
  }
}

async function captureTab(dir: string) {
  const api = win32();
  if (!api.SetThreadDpiAwarenessContext(-4n)) throw new Error("DPI-aware capture unavailable");
  const token = `dsh-nsh-${crypto.randomUUID()}`;
  let hwnd: Pointer | null = null;
  for (const name of ["cmd", "tui-home"]) {
    const frame = await Bun.file(join(dir, `${name}.json`)).json();
    if (process.stdout.columns !== 161 || process.stdout.rows !== 46) {
      throw new Error("Windows Terminal must fit 161 columns × 46 rows");
    }
    const body = replay(frame);
    if (!hwnd) {
      process.stdout.write(`\x1b]0;${token}\x07${body}`);
      await Bun.sleep(300); // Allow the terminal to publish its window title.
      hwnd = api.FindWindowW(wide("CASCADIA_HOSTING_WINDOW_CLASS"), wide(token));
      if (!hwnd) throw new Error("Cannot identify the dedicated Windows Terminal demo");
      process.stdout.write("\x1b]0;dsh-nsh\x07");
    } else {
      process.stdout.write(body);
    }
    await Bun.sleep(400); // Let the compositor finish the tab transition.
    const image = snapshot(api, hwnd);
    // Reject an empty/partial GPU surface, a stale chat frame on the home
    // screen, or an unexpected window. The native wordmark and Info panel
    // occupy different regions in the two scenes, independently of DPI.
    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const ink = (x: number, y: number, w: number, h: number) => {
      let count = 0;
      for (let row = Math.floor(y * height); row < (y + h) * height; row++) {
        for (let col = Math.floor(x * width); col < (x + w) * width; col++) {
          const offset = 4 * (row * width + col);
          if (data[offset + 3] > 128 && data[offset] > 128) count++;
        }
      }
      return count / (width * height * w * h);
    };
    const chat = name === "cmd";
    const mark = chat ? ink(0.01, 0.12, 0.26, 0.1) : ink(0.36, 0.34, 0.28, 0.11);
    const panel = ink(0.73, 0.1, 0.24, 0.6);
    if (mark < 0.2 || (chat ? panel < 0.01 : panel > 0.004) || ink(0.01, 0, 0.1, 0.05) < 0.005) {
      throw new Error(`Could not verify the native ${name} screenshot`);
    }
    await sharp(data, { raw: info })
      .png()
      .toFile(join(dir, `${name}.png`));
  }
}

if (import.meta.main) {
  const id = process.argv[2];
  if (!/^[a-f0-9-]{36}$/.test(id) || !process.env.WT_SESSION)
    throw new Error("Use capture() instead");
  const dir = join(tmpdir(), `dsh-tui-${id}`);
  let result = "ok";
  try {
    await captureTab(dir);
  } catch (error) {
    result = String(error);
  }
  await Bun.write(join(dir, "result"), result);
  await rename(join(dir, "result"), join(dir, "finished"));
}
