import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { crop, normalize, runNsh } from "../shared";

const desktop = [3240, 2025] as const;
const phone = [905, 1967] as const;
const screens = {
  "desktop-home": desktop,
  "phone-home": phone,
  desktop,
  chat: desktop,
  review: desktop,
  phone,
  bot: desktop,
  tablet: [2448, 1530],
  "model-picker": desktop,
  providers: desktop,
} as const;

// Only composite onto a freshly captured phone, never a published screenshot.
async function writePhone(src: string, dest: string): Promise<void> {
  const bars = join(import.meta.dir, "../../../docs/assets/screens/android-bars.png");
  const { width, height, hasAlpha } = await sharp(bars).metadata();
  if (width !== phone[0] || height !== phone[1] || !hasAlpha) {
    throw new Error(`android-bars.png must be a ${phone[0]}×${phone[1]} transparent overlay`);
  }
  await sharp(src)
    .composite([{ input: bars, left: 0, top: 0 }])
    .png({ compressionLevel: 9 })
    .toFile(dest);
}

export async function capture(out: string): Promise<void> {
  const raw = await mkdtemp(join(tmpdir(), "dsh-app-"));
  try {
    await runNsh(join(import.meta.dir, "scene.ts"), raw);
    for (const [name, [width, height]] of Object.entries(screens)) {
      const src = join(raw, `${name}.png`);
      const dest = join(out, `${name}.png`);
      await normalize(src, width, height);
      if (name === "model-picker") await crop(src, dest, [990, 389, 1260, 763]);
      else if (name === "providers") await crop(src, dest, [930, 110, 2020, 1150]);
      else if (name === "phone" || name === "phone-home") await writePhone(src, dest);
      else await copyFile(src, dest);
    }
  } finally {
    await rm(raw, { recursive: true, force: true });
  }
}
