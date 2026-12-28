// bun run --cwd packages/video showcase
import { createCanvas, loadImage, Path2D, type Image } from "@napi-rs/canvas";
import { join } from "node:path";
import sharp from "sharp";

const assets = join(import.meta.dir, "../../../docs/assets");
const scale = 2;
const canvas = createCanvas(1912 * scale, 820 * scale);
const ctx = canvas.getContext("2d");
ctx.scale(scale, scale);

// Downsample each full capture once with Lanczos. All positions below are
// logical pixels; only the physical glass rounds off the screen corners.
async function screen(name: string, width: number) {
  const source = join(assets, "screens", `${name}.png`);
  return loadImage(
    await sharp(source)
      .resize(width * scale)
      .png()
      .toBuffer(),
  );
}

const [desktop, phone, tablet, cmd] = await Promise.all([
  screen("desktop", 992),
  screen("phone", 246),
  screen("tablet", 612),
  screen("cmd", 610),
]);

if (Math.abs(tablet.width / tablet.height - 16 / 10) > 0.02) {
  throw new Error("Expected a landscape 16:10 capture for tablet.png");
}

function gradient(x: number, y: number, dx: number, dy: number, stops: [number, string][]) {
  const paint = ctx.createLinearGradient(x, y, x + dx, y + dy);
  for (const [offset, color] of stops) paint.addColorStop(offset, color);
  return paint;
}

function panel(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number | number[],
  paint: typeof ctx.fillStyle,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = paint;
  ctx.fill();
}

function glass(image: Image, x: number, y: number, radius: number) {
  const w = image.width / scale,
    h = image.height / scale;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  ctx.drawImage(image, x, y, w, h);
  ctx.restore();
}

function shadow(x: number, y: number, w: number, h: number, radius: number, blur: number) {
  ctx.save();
  ctx.shadowColor = "#00000059";
  ctx.shadowBlur = blur * scale;
  ctx.shadowOffsetY = (blur * scale) / 4;
  panel(x, y, w, h, radius, "#060709");
  ctx.restore();
}

// Tight occlusion at the point of contact, fading into a wider penumbra.
function contact(cx: number, bottom: number, width: number) {
  ctx.save();
  ctx.translate(cx, bottom);
  ctx.scale(width / 2, 25);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, "#00000084");
  shade.addColorStop(0.58, "#00000041");
  shade.addColorStop(1, "#00000000");
  ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function laptop() {
  const bottom = desktop.height / scale + 70;
  contact(820, bottom + 23, 1400);
  shadow(312, 34, 1016, bottom - 34, 21, 18);
  panel(
    312,
    34,
    1016,
    bottom - 34,
    [21, 21, 6, 6],
    gradient(312, 34, 1016, 120, [
      [0, "#e8eaee"],
      [0.05, "#898b90"],
      [0.32, "#505257"],
      [0.77, "#9b9ea3"],
      [1, "#63666c"],
    ]),
  );
  panel(314, 36, 1012, bottom - 36, [19, 19, 4, 4], "#25262a");
  panel(315, 37, 1010, bottom - 37, [18, 18, 3, 3], "#060608");
  panel(817, 39, 6, 6, 3, "#161719");
  panel(818.5, 40.5, 3, 3, 1.5, "#263043");
  glass(desktop, 324, 48, 8);

  // Recessed hinge, rolled front edge and machined thumb cutout.
  ctx.save();
  ctx.translate(820, bottom);
  panel(-453, -5, 906, 6, 1, "#161719");
  shadow(-553, 13, 1106, 10, 5, 7);
  const lip = new Path2D("M-603 0 H603 V6 Q602 17 571 22 H-571 Q-602 17 -603 6 Z");
  ctx.clip(lip);
  panel(
    -603,
    0,
    1206,
    22,
    0,
    gradient(-603, 0, 1206, 0, [
      [0, "#515256"],
      [0.008, "#f2f3f6"],
      [0.022, "#a5a7ac"],
      [0.06, "#e5e6e8"],
      [0.41, "#c7c9ce"],
      [0.84, "#b4b7bc"],
      [0.95, "#dadce1"],
      [0.99, "#767a80"],
      [1, "#e3e5e8"],
    ]),
  );
  panel(
    -603,
    0,
    1206,
    22,
    0,
    gradient(0, 0, 0, 22, [
      [0, "#ffffffcc"],
      [0.09, "#ffffff00"],
      [0.4, "#13161a16"],
      [0.72, "#11121573"],
      [1, "#030407f5"],
    ]),
  );
  panel(
    -95,
    -8,
    190,
    17,
    8,
    gradient(-95, 0, 190, 0, [
      [0, "#45474b"],
      [0.08, "#999ba1"],
      [0.5, "#b8bbc1"],
      [0.94, "#929499"],
      [1, "#3b3d41"],
    ]),
  );
  ctx.restore();
}

function handset() {
  const w = 266,
    h = phone.height / scale + 20;
  ctx.save();
  ctx.translate(1594, baseline - h);
  contact(w / 2, h, 356);
  shadow(0, 0, w, h, 40, 24);
  const metal = gradient(0, 0, 0, h, [
    [0, "#b8bbc2"],
    [0.03, "#555961"],
    [0.08, "#d0d2d5"],
    [0.24, "#7e8083"],
    [0.56, "#414346"],
    [0.86, "#717478"],
    [0.94, "#c9ccce"],
    [1, "#484b50"],
  ]);
  panel(-2, 114, 4, 34, 1.5, metal);
  panel(-2, 158, 4, 34, 1.5, metal);
  panel(w - 2, 147, 4, 58, 1.5, metal);
  panel(0, 0, w, h, 40, metal);
  panel(2.5, 2.5, w - 5, h - 5, 37.5, "#242528");
  panel(4, 4, w - 8, h - 8, 36, "#040405");
  glass(phone, 10, 10, 30);
  // Physical earpiece and lens in the capture's empty top safe area.
  panel(109, 4, 48, 1.5, 0.75, "#38393b");
  panel(128, 19, 10, 10, 5, "#030304");
  panel(131, 22, 4, 4, 2, "#141822");
  ctx.restore();
}

function slate() {
  const w = tablet.width / scale + 28,
    h = tablet.height / scale + 28;
  ctx.save();
  ctx.translate(50, 59);
  contact(w / 2, h, w + 74);
  shadow(0, 0, w, h, 24, 18);
  panel(
    0,
    0,
    w,
    h,
    24,
    gradient(0, 0, w, h, [
      [0, "#d0d2d6"],
      [0.32, "#515459"],
      [0.6, "#aaaeb5"],
      [1, "#494a4f"],
    ]),
  );
  panel(2, 2, w - 4, h - 4, 22, "#202126");
  panel(3, 3, w - 6, h - 6, 21, "#060608");
  // Landscape camera, centered along the long edge of the bezel.
  panel(w / 2 - 3.5, 4, 7, 7, 3.5, "#181a1e");
  panel(w / 2 - 1.5, 6, 3, 3, 1.5, "#333c4e");
  glass(tablet, 14, 14, 10);
  ctx.restore();
}

// Keep the native tabs and window controls as captured, including the frame.
function terminal() {
  const w = cmd.width / scale,
    h = cmd.height / scale;
  ctx.save();
  // End just before the desktop divider; leave the tablet sidebar and lower-left corner visible.
  ctx.translate(desktopDivider - 1 - w, baseline - h);
  shadow(0, 0, w, h, 6, 22);
  shadow(0, 0, w, h, 6, 5);
  panel(-0.5, -0.5, w + 1, h + 1, 6.5, "#ffffff66");
  ctx.drawImage(cmd, 0, 0, w, h);
  ctx.restore();
}

// The desktop capture uses a 284px sidebar in a 1440px logical viewport.
const laptopOffset = 328;
const desktopDivider = laptopOffset + 324 + Math.round((desktop.width / scale) * (284 / 1440));
const baseline = 775;
slate();
ctx.save();
ctx.translate(laptopOffset, 0);
laptop();
ctx.restore();
handset();
terminal();
const dest = join(assets, "showcase.webp");
const { size } = await sharp(canvas.toBuffer("image/png")).webp({ lossless: true }).toFile(dest);
console.log(`${dest}: ${canvas.width}×${canvas.height}, ${size} bytes`);
