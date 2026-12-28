// bun run --cwd packages/video features
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { join } from "node:path";
import sharp from "sharp";

const assets = join(import.meta.dir, "../../../docs/assets");
const canvas = createCanvas(2160, 900);
const ctx = canvas.getContext("2d");

// Keep UI pixels from the captured application. Resize only once, before
// compositing, so each label stays aligned to the output pixel grid.
async function place(
  name: string,
  x: number,
  y: number,
  width: number,
  options: {
    crop?: [number, number, number, number];
    radius?: number;
    fade?: [number, number, number, number];
  } = {},
) {
  const source = sharp(join(assets, "screens", `${name}.png`));
  if (options.crop) {
    const [left, top, w, h] = options.crop;
    source.extract({ left, top, width: w, height: h });
  }
  const image = await loadImage(await source.resize(width).png().toBuffer());
  const h = image.height;
  const layer = createCanvas(width, h);
  const surface = layer.getContext("2d");
  surface.beginPath();
  surface.roundRect(0, 0, width, h, options.radius ?? 0);
  surface.clip();
  surface.drawImage(image, 0, 0);
  surface.globalCompositeOperation = "destination-in";
  const [l, t, r, b] = options.fade ?? [0, 0, 0, 0];
  for (const [dx, dy] of [
    [l, 0],
    [0, t],
    [-r, 0],
    [0, -b],
  ]) {
    if (!dx && !dy) continue;
    const x0 = dx < 0 ? width : 0,
      y0 = dy < 0 ? h : 0;
    const mask = surface.createLinearGradient(x0, y0, x0 + dx, y0 + dy);
    mask.addColorStop(0, "transparent");
    mask.addColorStop(1, "black");
    surface.fillStyle = mask;
    surface.fillRect(0, 0, width, h);
  }
  ctx.save();
  ctx.shadowColor = "#000c";
  ctx.shadowBlur = 64;
  ctx.shadowOffsetY = 24;
  ctx.drawImage(layer, x, y);
  ctx.restore();
}

async function exportImage(name: string) {
  const { width, height } = canvas;
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, width * 0.016);
  ctx.fill();
  ctx.restore();
  const { size } = await sharp(canvas.toBuffer("image/png"))
    .webp({ lossless: true })
    .toFile(join(assets, `${name}.webp`));
  console.log(`${name}.webp: ${canvas.width}×${canvas.height}, ${size} bytes`);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

// Keep the first two preset columns intact under the native picker.
await place("providers", 54, 26, 1064, { crop: [0, 0, 1520, 1150], fade: [44, 48, 154, 51] });
await place("model-picker", 980, 154, 1116, { radius: 32 });
await exportImage("models");

// The permission prompt and the running controls are separate states.
// Retain one address bar and let the two HUD details fade into black.
await place("browser-permission", 78, 112, 2004, { radius: 32 });
await place("browser-pointer", 190, 422, 1310, { fade: [74, 65, 77, 133] });
await place("browser-stop", 1512, 496, 432, { fade: [40, 4, 40, 48] });
await exportImage("browser");

// Two distinct Supermesh views. Keep each overview chart whole and the
// native spacing between the Running and Ready columns of the ticket board.
await place("supermesh-overview", 64, 51, 714, { crop: [684, 200, 552, 297], radius: 27 });
await place("supermesh-overview", 64, 466, 714, { crop: [1256, 200, 552, 297], radius: 27 });
await place("supermesh-board", 839, 50, 1256, {
  crop: [609, 192, 1063, 676],
  fade: [12, 13, 12, 83],
});
await exportImage("supermesh");
