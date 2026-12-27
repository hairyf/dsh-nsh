import { $ } from "bun";
import { readdir, rm } from "node:fs/promises";
import sharp from "sharp";

const id = process.argv[2];
if (id !== "Hero" && id !== "Workspace") throw new Error("Expected Hero or Workspace");
const settings = {
  Hero: { fps: 20, width: 1440, poster: 0, quality: 32, stride: 1, outputWidth: 1080 },
  Workspace: { fps: 18, width: 1280, poster: 60, quality: 88, stride: 1, outputWidth: 1280 },
}[id];
const [
  poster = settings.poster,
  quality = settings.quality,
  step = settings.stride,
  width = settings.outputWidth,
] = process.argv.slice(3).map(Number);
if (
  ![poster, quality, step, width].every(Number.isInteger) ||
  poster < 0 ||
  quality < (id === "Hero" ? 4 : 1) ||
  quality > 100 ||
  step < 1 ||
  width < 1 ||
  width > settings.width
) {
  throw new Error(
    "Expected: [poster frame] [GIF colors 4..100 or WebP quality 1..100] [stride] [width]",
  );
}
const dest = `../../docs/assets/${id.toLowerCase()}`;
const frames = `out/${id}`;
if (process.env.REUSE_FRAMES !== "1") {
  await rm(frames, { recursive: true, force: true });
  await $`remotion render src/index.ts ${id} ${frames} --sequence --image-format=png --overwrite`;
}
const files = (await readdir(frames))
  .filter((f) => f.endsWith(".png"))
  .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
if (!files[poster]) throw new Error(`No frame ${poster}`);

// Clip each output after resizing. GIF only has a transparent palette index;
// PNG and WebP can retain fractional coverage on the curved edge.
async function roundedFrame(file: string, outputWidth: number, binaryAlpha = false) {
  const { data, info } = await sharp(file)
    .resize({ width: outputWidth })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const radius = width * 0.016;
  for (let y = 0; y < radius; y++) {
    for (let x = 0; x < radius; x++) {
      const distance = Math.hypot(radius - x - 0.5, radius - y - 0.5);
      const coverage = binaryAlpha
        ? Number(distance <= radius)
        : Math.max(0, Math.min(1, radius + 0.5 - distance));
      for (const row of [y, height - y - 1]) {
        for (const col of [x, width - x - 1]) {
          const alpha = (row * width + col) * 4 + 3;
          data[alpha] = Math.round(data[alpha] * coverage);
        }
      }
    }
  }
  return { data, info };
}

const still = await roundedFrame(`${frames}/${files[poster]}`, settings.width);
await sharp(still.data, { raw: still.info }).png().toFile(`${dest}.png`);

// Stack RGBA pages in one preallocated buffer. Quantize absolute timestamps
// rather than rounding repeating frame intervals. Hero uses an exact 50 ms
// per frame, a whole number of GIF centiseconds.
const pages = Math.ceil(files.length / step);
const ms = (i: number) => Math.round((i * 1000) / settings.fps);
const delay = [];
let height = 0,
  raw: Buffer | undefined;
for (let i = 0; i < files.length; i += step) {
  const { data, info } = await roundedFrame(`${frames}/${files[i]}`, width, id === "Hero");
  height = info.height;
  raw ??= Buffer.alloc(pages * data.length);
  // Use the same grey levels across frames: no changing dither pattern or
  // per-frame palette drift. Reserve a palette slot for unchanged pixels.
  if (id === "Hero") {
    const scale = 255 / (quality - 2);
    for (let j = 0; j < data.length; j += 4) {
      const value = Math.round(Math.round(data[j] / scale) * scale);
      data[j] = data[j + 1] = data[j + 2] = value;
    }
  }
  data.copy(raw, delay.length * data.length);
  delay.push(ms(Math.min(i + step, files.length)) - ms(i));
}
if (!raw) throw new Error("Empty render");
const image = sharp(raw, {
  raw: { width, height: height * pages, channels: 4, pageHeight: height },
});
const output = `${dest}.${id === "Hero" ? "gif" : "webp"}`;
if (id === "Hero") {
  image.gif({ colours: quality, delay, loop: 0, dither: 0, effort: 7 });
} else {
  image.webp({ quality, delay, loop: 0, effort: 5, smartSubsample: true });
}
const { size } = await image.toFile(output);
console.log(`${output}: ${width}×${height}, ${pages} frames, ${size} bytes`);
