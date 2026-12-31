# Architecture

`dsh-nsh` uses NSH hybrid mode so one Rust backend powers two distinct clients. `client/app/` implements a native desktop and Android client modeled after `dsh-go`. `client/tui/` implements a keyboard-first terminal client modeled after `dsh-tui`. Both clients share one root `nsh.json` manifest, one root `tsconfig.json`, and one Rust backend crate.

## Topology

```mermaid
flowchart TB
  App["client/app (Windows, macOS, Linux, Android)"] --> Bridge["crates/dsh-native (nshm FFI)"]
  Tui["client/tui (NSH --target tui)"] --> Bridge
  Shared["client/shared/ + client/components/"] --> App
  Shared --> Tui
  Bridge --> Server["server/ (dsh-nsh-server)"]
  Remote["Android and paired devices"] -->|"HTTP and WS :4820"| Server
  Server -->|"API-only profile nsh"| Dsh["DeepSeek Harness"]
  Server -->|"3-protocol local gateway"| Providers["Anthropic Messages, OpenAI Chat, OpenAI Responses"]
```

## Workspace layout

All source files use `kebab-case` names.

| Path | Responsibility |
| --- | --- |
| `nsh.json` | Single root NSH manifest shared by `client/app/app.tsx` and `client/tui/app.tsx`. |
| `theme.json` | Native NSH theme overlay that keeps default NSH tokens and sets accent colors to pure white in dark mode and pure black in light mode. |
| `server/` | Unified Rust backend (`dsh-nsh-server`). Handles zero-config `dsh` detection, private DSH installation, profile `nsh` setup, token-to-cookie authentication, `/api/remote.mux` streaming, transcript reduction, 3-protocol custom model channels, SSH hosts and pairing, local terminals, git status, foreign session migration, and the Axum server on port `4820`. |
| `crates/dsh-native/` | NSH native module (`#[native_module("dsh-native")]`) that embeds `server/` in-process with `bootstrapJson()`, `dispatch(action, paramsJson)`, `startServer()`, and `pollEventsJson()`. |
| `client/shared/` | Shared TypeScript types (`domain-types.ts`), reactive Signal store (`app-store.ts`), bilingual `en` and `zh-CN` strings (`i18n-catalog.ts`), slash-command matcher (`slash-commands.ts`), and shortcut validator (`keymap-config.ts`). |
| `client/components/native/` | Content blocks shared by both clients (`diff-view-card.tsx`, `dsh-ui-card.tsx`, `interaction-cards.tsx`). |
| `client/components/terminal/` | The built-in `nsh/base` Terminal owns emulation, rendering and keyboard input. `screen.tsx` forwards raw input, resize and incremental output to/from `server/src/pty.rs` (ConPTY on Windows, Unix PTYs elsewhere). `index.tsx` manages the tabs and shell menu. |
| `client/app/` | DSH Nsh desktop and mobile client: session and desktop settings navigation in `features/sessions/`, chat in `pages/chat.tsx`, session details and docked terminal in `features/workspace/session-detail.tsx`, full-screen mobile terminal in `pages/index.tsx`. |
| `client/tui/` | Dedicated `dsh-tui` client with its own configuration (`tui-config.ts`), terminal Launchpad (`ui/launchpad-screen.tsx`), bottom-anchored transcript (`ui/tui-chat-screen.tsx`), right-gutter turn rail (`ui/timeline-rail.tsx`), 3-row telemetry footer (`ui/tui-status-line.tsx`), `Ctrl+B` 9-tab split panel (`ui/split-side-panel.tsx`), floating overlays (`ui/tui-overlays.tsx`), and fullscreen scenes (`ui/tui-scenes.tsx`). |

### Client and plugin boundaries

- `client/app/shell/` owns window layout and navigation. `client/app/features/` groups chat, sessions, browser, side-chat, files, review and workspace. Native integration tests and their fixtures live in `client/app/tests/`; shared Bun tests live in `client/tests/unit/`.
- [Client extension points](../client/inject/) and [native hooks](../server/src/inject/) define the host contracts. The [registry](../plugins/registry/) selects adapters for each host.
- [Adapters](../plugins/adapt/) own their metadata, shared logic, views, services and tests. `plugins/internal/` contains bundled host plugins, including the browser agent embedded by the Rust runtime. These paths are distinct from the host's `plugins/*` RPC names.

## Zero-config runtime lifecycle

New desktop and TUI installations share `~/.dsh-nsh`. An explicit `DSH_HOME` takes precedence. If only `~/.dsh` has an NSH state file or NSH profile, upgrades keep using it. Mobile data directories are unchanged.

On a local desktop, choose **Add workspace → This computer → Import from DSH**. In the TUI, run `/workspace-import`. Opening the importer reads the DSH workspace registry and v4 session headers from `~/.dsh`. The desktop can also select another DSH data folder. Confirmation registers the selected local folders in the running host and copies their chat history and referenced attachments. Existing sessions are skipped. Project files stay in place. Accounts, provider settings and plugins stay in their original home.

1. The local DSH compatibility baseline is `server/dsh-version.txt`. Stable builds accept changes to the patch number (`0.4.x`). Prereleases keep the full core version and prerelease prefix fixed and accept changes to the final counter (`0.4.0-rc.x`). Explicit `DSH_BIN` takes priority and must be compatible. A compatible private update selected by the user takes precedence over automatic discovery. Auto checks all `PATH` and Desktop CLI candidates for a compatible DSH and falls back to the managed runtime. The desktop sidebar offers newer compatible npm releases for locally owned engines and restores the previous selection if restart fails. Auto prefers compatible user installations of Node.js, npm and pnpm independently. The Environment page can force a managed copy per tool or for all tools. NSH verifies managed tools before saving the selection for new terminals and the next engine start. Desktop fallbacks use SHA-256-pinned Node distributions (including npm) from nodejs.org and SHA-512-pinned pnpm from the npm registry under `$DSH_HOME/dsh-runtimes/`. Only child processes receive private PATH entries.
2. Offline builds embed a native dependency tree installed by Bun from `server/dsh.lock` with scripts disabled. Refresh that lock alongside the engine pin. The installer verifies the archive and probes the staged CLI before publishing it. Online installs try the pinned PyPI wheel first, then install the exact npm version of `@deepseek-ai/dsh`. Android runs the private Linux Node distribution through the same glibc loader as the standalone runtime. Settings → Environment reports versions and sources, controls tool selection and allows testing a download proxy. The memory setting controls Node old-space, not total process RSS.
3. Initialize `$DSH_HOME/profiles/nsh` with `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app`, and the shipped optional bundles without overwriting an existing user `cordis.patch.yml`. Before starting DSH, remove incompatible installed bundles from `dsh.profile.bundles` under the profile writer lock. Their dependencies stay installed for compatible updates.
4. Apply the [API-only overlay](../plugins/internal/api-only/cordis.patch.yml) last in both normal and safe mode. It keeps the Web bundle's loopback listener, authentication, controllers and uploads, disables the HTML fallback and browser plugin routes, and announces the token provider's URL on the private child stdout pipe. Rust exchanges `GET /?token=<tok>` for a cookie and connects to `/api/remote.mux`. Shared hosts must advertise `apiOnly`.

## Security boundaries

- Loopback validation rejects any non-loopback `dsh` launch URL.
- The embedded Axum HTTP and WebSocket server requires `Authorization: Bearer <token>` and rejects requests that carry an `Origin` header.
- Workspace file reads verify canonical prefix containment and reject `..` traversal.
- Provider API keys live in `secrets.json` (`0600` permissions on Unix) and stay redacted from `state.json`, diagnostic exports, and share codes.
