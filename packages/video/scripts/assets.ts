import { copyFile, cp, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { $ } from "bun";
import { desktop, durationInFrames, fps, session } from "../src/timeline";

await mkdir("public", { recursive: true });
const id = process.argv[2];
if (!id || id === "Hero" || id === "Film") {
  await copyFile("../../assets/icon.svg", "public/icon.svg");
}
if (!id || id === "Workspace") {
  for (const name of ["chat", "desktop", "review"]) {
    await copyFile(`../../docs/assets/screens/${name}.png`, `public/${name}.png`);
  }
}
if (!id || id === "Film") {
  if (durationInFrames >= 30 * fps) throw new Error("The film must be under 30 seconds");
  await cp("../../docs/assets/platforms", "public/platforms", { recursive: true });
  await copyFile("../../docs/assets/screens/bot.png", "public/bot.png");
  for (const { file, ranges } of [desktop, session]) {
    const source = `recordings/${file}`;
    const [width, height] = file === desktop.file ? [1920, 1080] : [1600, 900];
    const required = Math.max(...ranges.map(([, end]) => end));
    // Fail before rendering rather than holding the last frame of a short take.
    const { streams } =
      await $`bun run remotion ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate,r_frame_rate,nb_frames -of json ${source}`.json();
    const stream = streams[0];
    if (
      stream?.width !== width ||
      stream.height !== height ||
      stream.avg_frame_rate !== `${fps}/1` ||
      stream.r_frame_rate !== `${fps}/1` ||
      !(Number(stream.nb_frames) >= required)
    ) {
      throw new Error(
        `${source}: expected ${width} × ${height} at ${fps} fps, at least ${required} frames`,
      );
    }
    const target = `public/${file}`;
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
  }
  const { writeScore } = await import("./score");
  await writeScore();
}
