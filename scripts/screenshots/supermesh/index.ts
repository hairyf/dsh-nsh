import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalize, runNsh } from "../shared";

export async function capture(out: string): Promise<void> {
  const temp = await mkdtemp(join(tmpdir(), "dsh-supermesh-"));
  try {
    await runNsh(join(import.meta.dir, "scene.ts"), temp);
    const overview = join(temp, "supermesh-overview.png");
    const board = join(temp, "supermesh-board.png");
    await normalize(overview, 1920, 1368);
    await normalize(board, 2280, 1440);
    await copyFile(overview, join(out, "supermesh-overview.png"));
    await copyFile(board, join(out, "supermesh-board.png"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
