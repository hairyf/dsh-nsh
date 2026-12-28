// bun packages/video/scripts/gallery.ts
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import sharp from "sharp";

const assets = join(import.meta.dir, "../../../docs/assets");
const output = join(assets, "gallery");
await mkdir(output, { recursive: true });

// Use the native terminal width for every row. Round each capture separately,
// leaving any subpixel rounding remainder in the transparent gutter.
const width = 2308;
const radius = Math.round(width * 0.016);
const gap = Math.round(width * 0.015);

async function row(name: string, ...screens: string[]) {
  const images = screens.map((id) => sharp(join(assets, "screens", `${id}.png`)));
  const dimensions = await Promise.all(images.map((image) => image.metadata()));
  const ratio = dimensions.reduce((sum, size) => sum + size.width / size.height, 0);
  const height = Math.round((width - gap * (images.length - 1)) / ratio);
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");

  for (const [index, image] of images.entries()) {
    const size = images.length === 1 ? { width } : { height };
    const capture = await loadImage(await image.resize(size).png().toBuffer());
    const x = index === 0 ? 0 : width - capture.width;
    context.save();
    context.beginPath();
    context.roundRect(x, 0, capture.width, height, radius);
    context.clip();
    context.drawImage(capture, x, 0);
    context.restore();
  }

  const dest = join(output, `${name}.webp`);
  const { size } = await sharp(canvas.toBuffer("image/png")).webp({ lossless: true }).toFile(dest);
  console.log(`${name}: ${width}×${height}, ${size} bytes`);
}

await row("home", "desktop-home", "phone-home");
await row("terminal", "tui-home");
await row("tests", "phone", "cmd");
for (const name of ["bot", "chat", "desktop", "review"]) await row(name, name);
