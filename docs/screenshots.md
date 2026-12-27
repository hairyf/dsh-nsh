# README screenshots

Run from the repository root with the pinned Bun version. Install the workspace once with `bun install --frozen-lockfile`.

```sh
bun run screenshots --compose           # Rebuild static images from the checked-in PNGs
bun run screenshots                     # Recapture all four groups and rebuild static images
bun run screenshots app browser         # Recapture selected groups only, then rebuild static images
bun run screenshots --compose --motion  # Also rerender the workspace loop and its poster
bun run screenshots --help
```

`--compose` works without NSH on Windows, macOS and Linux. It rebuilds the rounded [gallery](assets/gallery/), device showcase and feature close-ups. `--motion` is optional with any mode and requires the [video workspace prerequisites](../packages/video/README.md), including Chrome Headless Shell on first render. The hero and film are separate.

For fresh captures, use Windows with the project’s NSH toolchain and dependencies already cached for `nsh test --offline`. Each scene uses a temporary `DSH_HOME` and sample content. The `tui` group also needs Windows Terminal (`wt.exe`) and an interactive desktop. It replays NSH terminal cells in a separate Command Prompt window and captures only that window with `PrintWindow`.

| Group       | Captures                                                                           |
| ----------- | ---------------------------------------------------------------------------------- |
| `app`       | Desktop, phone and 16:10 landscape tablet, review, Bot, providers and model picker |
| `browser`   | Permission prompt, pointer and stop control, without loading a website             |
| `supermesh` | Overview and ticket board                                                          |
| `tui`       | Terminal home and split session                                                    |

The [capture scripts](../scripts/screenshots/) stage and validate all selected PNGs before replacing their [originals](assets/screens/). If composition fails, the script restores the previous images. The existing [tui.png](assets/screens/tui.png) remains a fixed input and is not recaptured. Review the resulting image diff before committing.

Phone and tablet layouts are Windows previews, not device captures. After normalizing each phone capture, the `app` group applies the [Android API 35 emulator’s status and navigation bars](assets/screens/android-bars.png) once, saving them in [phone.png](assets/screens/phone.png) and [phone-home.png](assets/screens/phone-home.png). The README images use these PNGs directly. If you replace the overlay, run `bun run screenshots app`; `--compose` alone reuses the existing phone PNGs.

The promotional film’s team scene uses the original [bot.png](assets/screens/bot.png) with its original camera movement and typography. The [video workspace](../packages/video/) uses separate live recordings for the desktop and terminal scenes. Render the README workspace loop separately with `bun run screenshots --compose --motion`.

To update a scene, edit its fixture and steps in the group directory. Use `const out = "__OUTPUT__";` for the temporary output path. Keep scene files named `scene.ts`, not test files. Register new PNG names in the [entry point](../scripts/screenshots.ts) and update the relevant [compositor](../packages/video/scripts/) if needed.
