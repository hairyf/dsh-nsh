<p align="center">
  <b>English</b> · <a href="README.zh.md">简体中文</a> · <a href="docs/architecture.md">Architecture</a> · <a href="docs/commands.md">Commands</a> · <a href="docs/parity-matrix.md">Parity Matrix</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg" />
    <img src="assets/logo-dark.svg" alt="dsh-nsh" width="420" />
  </picture>
</p>

<p align="center">
  Native DeepSeek Harness client for <b>Windows</b>, <b>macOS</b>, <b>Linux</b>, <b>Android</b>, and <b>Terminal</b> powered by NSH hybrid mode and one Rust backend.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/NSH-0.11.0-111111?style=flat-square" alt="NSH 0.11.0" />
  <img src="https://img.shields.io/badge/Rust-2024-111111?style=flat-square" alt="Rust 2024" />
  <img src="https://img.shields.io/badge/Targets-Win%20%7C%20macOS%20%7C%20Linux%20%7C%20Android%20%7C%20TUI-111111?style=flat-square" alt="Targets" />
  <img src="https://img.shields.io/badge/License-MIT-111111?style=flat-square" alt="MIT License" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png" />
    <img src="docs/assets/hero-dark.png" alt="dsh-nsh desktop workspace" width="100%" />
  </picture>
</p>

## Why dsh-nsh

- **One backend across every target.** `server/` (`dsh-nsh-server`) runs in-process inside `crates/dsh-native` for local clients and serves HTTP and WebSocket APIs on port `4820` for Android and paired hosts.
- **Two platform-native interfaces.** `client/app/app.tsx` follows `dsh-go` with a collapsible session drawer, centered reading column, floating composer, and 8-tab Session Details drawer. `client/tui/app.tsx` follows `dsh-tui` with a keyboard-first Launchpad, bottom-anchored terminal transcript, right-gutter `TimelineRail`, 3-row telemetry `StatusLine`, and `Ctrl+B` 9-tab split panel.
- **Zero-config DeepSeek Harness startup.** Defaults to profile `nsh`, detects local `dsh` installations, and downloads the SHA-256 verified standalone wheel from PyPI when `dsh` is missing.
- **Native monochrome presentation.** Keeps the native NSH theme untouched through `theme.json` and overrides only accent tokens to pure white in dark mode and pure black in light mode.

## Quick start

```sh
# Desktop app (Windows, macOS, Linux)
pnpm run dev

# Terminal client (--target tui)
pnpm run dev:tui

# Standalone Rust backend (default 127.0.0.1:4820, profile nsh)
cargo run -p dsh-nsh-server -- serve --auto-dsh

# Environment diagnostics
cargo run -p dsh-nsh-server -- doctor
```

<h3 align="center">Keyboard-first terminal client on the same Rust engine</h3>
<p align="center">
  Launchpad, bottom-anchored transcript, right-gutter <code>TimelineRail</code>, <code>Ctrl+B</code> 9-tab split panel, <code>Alt+Z</code> zoom, 5-segment context bar, and live TPS sparkline.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tui-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/tui-light.png" />
    <img src="docs/assets/tui-dark.png" alt="dsh-nsh terminal workspace" width="100%" />
  </picture>
</p>

<h3 align="center">Devices, schedules, MCP, plugins, and custom providers</h3>
<p align="center">
  Manage SSH hosts, mobile pairing codes, cron schedules, MCP servers, plugins, interactive terminals, and OpenAI or Anthropic custom providers in one workspace.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/devices-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/features-light.png" />
    <img src="docs/assets/devices-dark.png" alt="dsh-nsh devices and features" width="100%" />
  </picture>
</p>

## Workspace structure

| Path | Role |
| --- | --- |
| `nsh.json` | Single root NSH manifest shared by both clients. |
| `client/app/` | Dedicated `dsh-go` client for Windows, macOS, Linux, and Android (`client/app/app.tsx`). |
| `client/tui/` | Dedicated `dsh-tui` client for terminal targets (`client/tui/app.tsx --target tui`). |
| `client/components/` | Low-level content blocks shared by both clients (`diff-view-card.tsx`, `dsh-ui-card.tsx`, `interaction-cards.tsx`, `terminal-pane.tsx`). |
| `client/shared/` | Reactive Signal store, bilingual `en` and `zh-CN` strings, slash-command matcher, and shortcut validator. |
| `crates/dsh-native/` | Native NSH crate (`#[native_module("dsh-native")]`) embedding `server/` in-process. |
| `server/` | Unified Rust backend (`dsh-nsh-server`), DSH protocol client, 3-protocol translating gateway, and CLI. |
| `theme.json` | Native NSH theme overlay with monochrome inverse accent tokens. |

## Verification

```sh
# Rust workspace check and unit tests
cargo test --workspace

# NSH typecheck, headless tests, TUI tests, and QuickJS bytecode builds
pnpm run typecheck
pnpm run test
pnpm run test:tui
pnpm run build

# Lint TypeScript and TSX sources
pnpm run lint
```

<details>
<summary>Cross-platform packaging commands</summary>

```sh
nsh package client/app/app.tsx --target windows --icon assets/icon.png
nsh package client/app/app.tsx --target macos --icon assets/icon.png
nsh package client/app/app.tsx --target linux --icon assets/icon.png
nsh package client/app/app.tsx --target android --icon assets/icon.png
nsh package client/tui/app.tsx --target tui
```

</details>

## Documentation

- [Architecture](docs/architecture.md)
- [Commands and shortcuts](docs/commands.md)
- [Feature parity matrix](docs/parity-matrix.md)

## License

[MIT](LICENSE)
