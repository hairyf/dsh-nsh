import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crop, normalize, runNsh } from "../shared";

export async function capture(out: string): Promise<void> {
  const temp = await mkdtemp(join(tmpdir(), "dsh-browser-"));
  try {
    await runNsh(join(import.meta.dir, "scene.ts"), temp);
    const sheet = join(temp, "browser.png");
    await normalize(sheet, 2160, 1230);
    // One 3x render: the HUD starts after the two tabs (108 + 160 points).
    await crop(sheet, join(out, "browser-permission.png"), [0, 0, 2160, 246]);
    await crop(sheet, join(out, "browser-pointer.png"), [735, 804 + 190, 630, 182]);
    await crop(sheet, join(out, "browser-stop.png"), [940, 645, 282, 144]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
