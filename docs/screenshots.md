# README screenshots

Run `bun install --frozen-lockfile` from the repository root with the pinned Bun version.

| Task | Command |
| --- | --- |
| Rebuild the [gallery](assets/gallery/), device showcase and close-ups from [saved PNGs](assets/screens/) on Windows, macOS or Linux | `bun run screenshots --compose` |
| Also render the workspace loop and poster with the [video prerequisites](../packages/video/README.md) | `bun run screenshots --compose --motion` |
| Recapture all groups on Windows and rebuild static images | `bun run screenshots` |
| Recapture selected groups | `bun run screenshots app browser` |

Fresh captures need the NSH toolchain and cached dependencies for `nsh test --offline`. Scenes use sample data and a temporary `DSH_HOME`. Review image diffs before committing.

- `app` captures desktop, review, Bot, providers and models. Phone and tablet are Windows previews. After replacing the [Android API 35 bars](assets/screens/android-bars.png), run `bun run screenshots app` to bake them into both phone PNGs. Composition reuses the saved images.
- `browser` captures permission, pointer and stop controls without visiting a website. `supermesh` captures the overview and ticket board.
- `tui` needs Windows Terminal (`wt.exe`) and an interactive desktop. It replays terminal cells in a Command Prompt window for home and split views. [tui.png](assets/screens/tui.png) stays a fixed input.

Edit fixtures and steps in each [group](../scripts/screenshots/). Use `scene.ts` with `const out = "__OUTPUT__"`. Register new images in the [entry point](../scripts/screenshots.ts) and [compositor](../packages/video/scripts/).

The hero and promotional film render separately. The film uses [bot.png](assets/screens/bot.png) for its team scene and live recordings for desktop and terminal.
