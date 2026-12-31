<p align="center">
  <img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/hero.gif" alt="DSH NSH" width="100%" />
</p>

<p align="center">
  A native <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> client for local and remote sessions, with DS Bot group chats and a terminal UI.
</p>

<p align="center">
  <a href="https://github.com/hairyf/dsh-nsh#desktop"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/platforms/windows.svg" alt="Windows" /></a>
  <a href="https://github.com/hairyf/dsh-nsh#desktop"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/platforms/macos.svg" alt="macOS" /></a>
  <a href="https://github.com/hairyf/dsh-nsh#desktop"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/platforms/linux.svg" alt="Linux" /></a>
  <a href="https://github.com/hairyf/dsh-nsh#mobile"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/platforms/android.svg" alt="Android" /></a>
  <a href="https://github.com/hairyf/dsh-nsh#mobile"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/platforms/ios.svg" alt="iOS" /></a>
  <a href="https://github.com/hairyf/dsh-nsh#terminal"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/platforms/tui.svg" alt="TUI" /></a>
</p>

<p align="center">
  <a href="https://github.com/hairyf/dsh-nsh#download">Download</a> · <a href="https://github.com/hairyf/dsh-nsh#documentation">Documentation</a> · <b>English</b> · <a href="https://github.com/hairyf/dsh-nsh/blob/main/README.zh.md">简体中文</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/showcase.webp" alt="Code review on desktop, a phone conversation, a Bot group chat on a tablet, and a diff with test results in Windows Command Prompt" width="100%" />
</p>
<p align="center"><sub>Atlas demo data. The phone and tablet views are responsive previews on Windows. The terminal is a Command Prompt tab in Windows Terminal.</sub></p>

## DS Bot

<img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/bot.webp" alt="Atlas Search group chat: Aria asks Finn to share the speed test results while Nova checks edge cases" width="100%" />

With [DS Bot](https://github.com/hairyf/dsh-nsh/blob/main/plugins/builtin/bot/meta.md) enabled on the host, group chats and Classic share a connection but keep separate drafts.

## Models and providers

Whether you run locally or on a paired computer, choose a provider in **Settings**, then group the picker by **Model** or **Provider** to find and switch models.

<img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/models.webp" alt="Provider settings and the model picker" width="100%" />

<details>
<summary>New session · desktop, phone and terminal</summary>

<img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/home.webp" alt="New session on desktop and in the phone layout" width="100%" />

<a href="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/tui-home.png"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/terminal.webp" alt="New session in Windows Terminal" width="100%" /></a>

Full size: [Desktop](https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/desktop-home.png) · [Phone](https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/phone-home.png) · [Terminal](https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/tui-home.png)

</details>

<details>
<summary>In session · code review, group chat and tests</summary>

### Review a change

Ask for a change, then open **Review** alongside the conversation. Select a file to inspect the diff and comment on individual lines.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/workspace.png" />
    <img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/workspace.webp" alt="Opening Review and inspecting a file beside the conversation" width="100%" />
  </picture>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/chat.png"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/chat.webp" alt="Conversation before review" width="49%" /></a>
  <a href="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/desktop.png"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/desktop.webp" alt="Changed files beside the conversation" width="49%" /></a>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/review.png"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/review.webp" alt="Line-by-line diff" width="49%" /></a>
  <a href="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/bot.png"><img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/bot.webp" alt="Atlas Search group chat in DS Bot" width="49%" /></a>
</p>

<img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/gallery/tests.webp" alt="Phone conversation and test results in Windows Terminal" width="100%" />

Full size: [Phone](https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/phone.png) · [Tablet](https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/tablet.png) · [Terminal](https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/screens/cmd.png)

</details>

<details>
<summary>Browser control · approve each site and stop at any time</summary>

<img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/browser.webp" alt="Site permission prompt, the browser agent’s pointer in action and the Stop button" width="100%" />

</details>

<details>
<summary>Supermesh · desktop ticket board</summary>

<img src="https://raw.githubusercontent.com/hairyf/dsh-nsh/main/docs/assets/supermesh.webp" alt="Supermesh dashboard showing task charts and ticket progress" width="100%" />

</details>

In the terminal, `/resume` reopens a session and `Ctrl+B` toggles the side panel. With [Third Kernel](https://github.com/hairyf/dsh-nsh/blob/main/plugins/builtin/kernel/meta.md) enabled, `/kernel` switches kernels for this session only.

Missing a plugin? [Open an issue](https://github.com/hairyf/dsh-nsh/issues/new?template=feature_request.yml) with a link to the plugin and how you’d use it, or [submit a pull request](https://github.com/hairyf/dsh-nsh/compare).

## Download

### Desktop

Check [GitHub Releases](https://github.com/hairyf/dsh-nsh/releases) for installers. **Standard** downloads missing dependencies on first run. For setup without internet access, choose **Offline**. It bundles DeepSeek Harness, Node.js and pnpm. Cloud models still need a connection.

| Platform | Standard · x64 and ARM64 | Offline |
| --- | --- | --- |
| Windows | `.exe` or `.msi` | `Offline.exe` · x64 |
| macOS | `.dmg` | `Offline.x64.dmg` · Intel, `Offline.aarch64.dmg` · Apple silicon |
| Linux | `.AppImage` or `.deb` | `Offline.deb` · x64 |

### Mobile

Check the assets for your version on [GitHub Releases](https://github.com/hairyf/dsh-nsh/releases).

- **Android** — `DSH.NSH_X.Y.Z.apk` covers both `arm64-v8a` and `x86_64`. Choose **Run on this phone** or paste a pairing link from **Devices** on your computer.
- **iOS** — `DSH.NSH_X.Y.Z.unsigned.ipa` targets physical arm64 devices. Sign the embedded frameworks, extension and app before installing. Choose **Run on this phone** to use the bundled engine or pair with a computer.

Want to connect from the official DSH desktop app? Install `dsh-nsh-link`:

```sh
dsh plugin --profile web add dsh-nsh-link
```

> [Run from source](https://github.com/hairyf/dsh-nsh#development) with `bun run dev:android` or `bun run dev:ios` (macOS and Xcode). The iOS development host supports pairing. [Package the device app](https://github.com/hairyf/dsh-nsh/blob/main/docs/apple-signing.md) for the embedded engine.

### Terminal

Install with the command below. Requires Node.js 18+ on Windows, macOS or Linux (glibc), x64 or ARM64:

```sh
npm install -g dsh-nsh@alpha --include=optional
dnsh # or dsh-nsh
```

> [Run from source](https://github.com/hairyf/dsh-nsh#development) with `bun run dev:tui`. [TUI package](https://www.npmjs.com/package/dsh-nsh)

## Documentation

[Extension development, mount points and publisher verification](https://github.com/hairyf/dsh-nsh/blob/main/docs/extensions.md)

[Commands and shortcuts](https://github.com/hairyf/dsh-nsh/blob/main/docs/commands.md) · [macOS and iOS signing](https://github.com/hairyf/dsh-nsh/blob/main/docs/apple-signing.md) · [Render the demo video](https://github.com/hairyf/dsh-nsh/blob/main/packages/video/README.md) · [Architecture](https://github.com/hairyf/dsh-nsh/blob/main/docs/architecture.md)

## Development

Install [NSH 0.11.1](https://github.com/longbridge/nsh/releases/tag/v0.11.1), [Rust](https://rustup.rs/) and [Bun](https://bun.sh/). From the repository root:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run dev
```

<details>
<summary>Source layout, server and checks</summary>

The [app](https://github.com/hairyf/dsh-nsh/tree/main/client/app/) and [TUI](https://github.com/hairyf/dsh-nsh/tree/main/client/tui/) share a [Rust backend](https://github.com/hairyf/dsh-nsh/tree/main/server/) through the [native bridge](https://github.com/hairyf/dsh-nsh/tree/main/crates/dsh-native/). [Built-in extensions](https://github.com/hairyf/dsh-nsh/tree/main/plugins/builtin/) and [external plugins](https://github.com/hairyf/dsh-nsh/tree/main/examples/extension/) share the [Cordis host](https://github.com/hairyf/dsh-nsh/blob/main/client/inject/cordis.ts). See the [release workflow](https://github.com/hairyf/dsh-nsh/blob/main/.github/workflows/release.yml) and [TUI packaging guide](https://github.com/hairyf/dsh-nsh/blob/main/packages/dsh-nsh/packaging.md).

Run `bun run screenshots` to refresh the [README screenshots](https://github.com/hairyf/dsh-nsh/blob/main/docs/screenshots.md).

Provider and model defaults come from `model-bank`. Add or override providers, models and capabilities by upstream ID in [config/providers.ts](https://github.com/hairyf/dsh-nsh/blob/main/config/providers.ts). After editing the patch or updating the dependency with `bun add --exact model-bank@<version>`, run `bun scripts/check-provider-data.ts` to regenerate the catalog. Use `--check` to verify it and the [brand assets](https://github.com/hairyf/dsh-nsh/blob/main/client/app/features/providers/brand-assets.ts) offline.

```sh
# Standalone server (127.0.0.1:4820, profile nsh)
cargo run -p dsh-nsh-server -- serve --auto-dsh

# Diagnostics and checks
cargo run -p dsh-nsh-server -- doctor
cargo test --locked --workspace
bun run test
bun run lint
bun run build
```

</details>

Read [AGENTS.md](https://github.com/hairyf/dsh-nsh/blob/main/AGENTS.md) before contributing. The [plugin adaptation guide](https://github.com/hairyf/dsh-nsh/blob/main/docs/adapt.md#english) explains how to record the upstream version, register entry points and test your adapter.

## Credits and license

DSH NSH is an independent community client built with [NSH](https://github.com/longbridge/nsh).

The app and terminal interfaces draw inspiration from [DSH Go](https://github.com/ccch1mneyyy/dsh-Go) and [dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI), and Bot mode is adapted from [DS Bot](https://github.com/Fei-Craft/DS-Bot).

Thanks to the contributors of these projects.

[AGPL-3.0-only](https://github.com/hairyf/dsh-nsh/blob/main/LICENSE) © Hairyf. The `@dsh-nsh/extensions` type declarations use the [MIT license](https://github.com/hairyf/dsh-nsh/blob/main/packages/extensions/LICENSE).

Third-party terms: [NSH Gallery](https://github.com/hairyf/dsh-nsh/blob/main/client/components/gallery-ui/NOTICE.md) · [DS Bot](https://github.com/hairyf/dsh-nsh/blob/main/plugins/builtin/bot/NOTICE.txt) · [Provider icons](https://github.com/hairyf/dsh-nsh/blob/main/client/app/features/providers/brand-NOTICES.txt).
