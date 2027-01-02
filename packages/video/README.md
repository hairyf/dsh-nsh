# DSH NSH · Motion

Local Remotion compositions for the product film and README. Install the Bun workspace from the repository root, then run commands inside this package:

```sh
bun install --frozen-lockfile
cd packages/video
bun run typecheck
bun run preview
```

From the repository root, use `bun run screenshots` to recapture the UI or `bun run screenshots --compose` to rebuild images from existing captures. See the [screenshot guide](../../docs/screenshots.md).

Use the Bun version pinned in the root manifest and a current Node.js LTS for the Remotion CLI. The first render downloads Chrome Headless Shell. For the film's Chinese type, install Microsoft YaHei, PingFang SC or Noto Sans CJK SC on the render host. Fonts and film media are local.

| Command             | Output                                                                               |
| ------------------- | ------------------------------------------------------------------------------------ |
| `bun run render`    | `out/dsh-nsh.mp4` · 1920 × 1080, 30 fps, 29.1 s, H.264/AAC                           |
| `bun run workspace` | `../../docs/assets/workspace.{webp,png}` · 8 s review loop and full-resolution still |
| `bun run hero`      | `../../docs/assets/hero.{gif,png}` · 10 s particle loop and full-resolution still    |
| `bun run features`  | `../../docs/assets/{models,browser,supermesh}.webp` · 2160 × 900 feature close-ups   |
| `bun run gallery`   | Seven rounded README gallery images                                                  |
| `bun run showcase`  | `../../docs/assets/showcase.webp` · desktop, phone, tablet and terminal in use       |

## Film

`Film` opens with the chevron from `assets/icon.svg` and two lines introducing the AI agent for office work and programming. It then shows how to select DeepSeek V4 Pro and turn a launch plan into a checklist, followed by TUI measurements, a single `dnsh` type-in, a full-screen TUI session (`recordings/tui/session.mp4`) and the team conversation.

The desktop take (`recordings/app/desktop.mp4`) uses the Windows NSH test host with a 30 fps capture clock and isolated Atlas Launch demo data. Starting on DeepSeek V4 Flash, the user opens the combined model and reasoning control, chooses Model, filters the picker with `deepseek`, selects DeepSeek V4 Pro through DeepSeek Custom and confirms the new model on the toolbar. The edit isolates the picker, follows the Pro label back to the full 1920 × 1080 workspace and keeps that framing through the task. The user types “整理成发布清单”, clicks Send and opens New tab → Files → `launch.md` to inspect the three checklist items. The UI is real, but the conversation and files use an isolated, in-memory example. It demonstrates the workflow, not live inference or disk-write speed.

Only idle holds are cut from the desktop take. During the eight intervening frames of the panel opening, regions of source frames 260 and 269 move together at native scale so the inspector does not briefly cover the request. The request, reply and checklist are visible together for 52 frames before the transition to metrics.

`src/timeline.ts` specifies zero-based source frame ranges `[first, end)`. The Windows Terminal captures replay output from the packaged CLI, aligning the question with the original keystroke frames. The typographic prompt follows the four original keystrokes, with no second replay of the command. Enter at frame 445 opens directly onto the full-width 16:9 terminal viewport. The film holds that opening frame during the reveal, then plays the session from film frame 469. The 30 fps source ranges `[0, 107)` and `[118, 223)` skip the transient reverse-video `grep` highlight. The sidebar, transcript, input, native scroll and status line stay together at a fixed scale from the first question keystroke through the response. The team sequence keeps the original camera move and typography over `docs/assets/screens/bot.png`. The separate `recordings/app/team.mp4` shows the Atlas Launch group details opening and closing before the user drafts “Finn, can you share the link?”

After replacing a take, check the cuts in Studio. `scripts/assets.ts` checks the resolution, frame rate and available frames before copying the original files into `public/`. `bun run preview` stages all three compositions; `bun run render` stages only the film. To stage the film without rendering, run `bun scripts/assets.ts Film` from this package. It needs `assets/icon.svg`, the 3240 × 2025 `docs/assets/screens/bot.png` and the two recordings above, not separate command or team footage. Keep `public/` and `out/` local.

### Film soundtrack

The film uses `recordings/film-music.mp3`. The mix starts 10,000 samples into the 48 kHz recording (about 208 ms) and follows the existing 873-frame edit (29.1 seconds). The asset script adds the timed keystrokes and writes the stereo mix to `public/score.wav`. A missing, unreadable or too-short recording stops the build.

### Recording a new TUI take

Use a dedicated 114-column × 32-row Windows Terminal window with the Command Prompt profile on Windows x64, Bun 1.5, Node and npm. Use an offline DSH runtime on the same drive as the temporary workspace. From this package, run `bun scripts/record-tui/index.ts <absolute-tui-bundle-dir> <absolute-dsh-exe>`.

The script runs the packaged CLI in a private `cmd.exe` child process with a temporary profile and workspace. It writes only to the child's pseudoterminal, not the desktop keyboard. Do not type into the window or resize it: external input or a size mismatch aborts the run. The script replaces the private workspace path with equal-width spaces. A local Messages example provider asks DSH to run `grep` on the package manifest for CLI aliases. No hosted model is involved.

Start capturing **only that window** during the five-second pause after the script types `/panel toggle`, **before** it sends Enter. Enter opens the chat with the default Info sidebar and starts the native wordmark sweep. The script waits 3,560 ms, types `List the CLI aliases.` at 68 ms per character and submits it. Keep recording through the completed reply.

The raw capture may include setup frames. Locate the first illuminated column of the wordmark, the actual keystrokes and the completed reply in the new take. Update the source ranges and key timings from those frames rather than reusing the previous cut. For the current 1650 × 983 Windows Graphics Capture take, `crop=1616:909:8:65,scale=1600:900:flags=lanczos` removed only system chrome and kept the terminal at 16:9. Check the new capture's bounds before cropping. The archived 114 × 30 take `recordings/tui/terminal.mp4` documents command key timings only; it is neither staged nor replayed.

### Measurements

The three numbers come from [an independent Windows x64 TUI measurement](recordings/metrics/tui-win32-x64.json), not the film or desktop app. The two timings are medians of seven isolated runs after one warm-up. Startup measures native process launch to first prompt output in ConPTY, not a cold boot, npm launch, terminal paint or kernel readiness. Menu latency starts when `/` is written and ends when command candidates arrive. No model request is timed. The third value sums the compressed npm archives for the launcher and Windows x64 platform, excluding the separate kernel. Use the inner `.tgz` files in the `npm-tui-cli` and `npm-tui-win32-x64` artifacts from [the same GitHub Actions release build](https://github.com/hairyf/dsh-nsh/actions/runs/52089165827), not the outer ZIPs. This measures build artifacts, not a registry download or proof of publication. It reads `installPackage.bytes` and displays decimal MB to one decimal place (1 MB = 1,000,000 bytes).

To remeasure on a quiet Windows x64 host, run `bun scripts/measure/tui-win32-x64.ts <unpacked-app-dir> <offline-dsh-exe> <scratch-dir>` with the original platform package and DSH resources. Inspect stdout and update only the timing fields, preserving `installPackage` and `protocol.installPackage`. To verify the compressed package size separately, run `bun scripts/measure/install-package.ts <directory>` with both matching `.tgz` files in that directory.

## README images

The banner uses only `assets/icon.svg`. The standalone workspace loop uses `chat.png`, `desktop.png` and `review.png` from `docs/assets/screens/`. The root README includes it under “In session”, with `workspace.png` as the static fallback. If the desktop layout changes, recheck the pointer in `src/Workspace.tsx`.

`showcase` combines `desktop.png`, `phone.png`, `tablet.png` and `cmd.png` from `docs/assets/screens/`. The phone and tablet are responsive Windows previews, not physical devices. At capture time, the screenshot script overlays `android-bars.png` (clock, battery and gesture bar from an Android API 35 emulator) once on `phone.png` and `phone-home.png`. Use these captures as-is; do not add the bars again. The Windows Terminal example shows a sample character frame captured with Windows Graphics Capture. `features` crops and composites native UI details from the same directory. Browser permission and running controls show separate states, not a loaded webpage. The Supermesh close-up pairs two separate views: overview charts and the ticket board.

`Hero` and `Workspace` render as PNG sequences. `scripts/loop.ts` encodes those with sharp; it accepts four optional positional arguments: still frame (zero-based), GIF palette size or WebP quality, frame stride, and animated image width. `bun run hero 0 32 1 1080` produces a 1080 × 300 monochrome GIF with transparent rounded corners at 20 fps (200 frames, 50 ms/frame) with a 1440 × 400 PNG still. The workspace WebP preserves its own 18 fps timeline. Both animations loop indefinitely.
