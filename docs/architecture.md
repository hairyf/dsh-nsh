# Architecture

The [NSH manifest](../nsh.json) and [TypeScript config](../tsconfig.json) cover the App and TUI. Both embed the same Rust backend.

## Topology

```mermaid
flowchart TB
  App["client/app (Windows, macOS, Linux, Android, iOS)"] --> Bridge["crates/dsh-native (nshm FFI)"]
  Tui["client/tui (NSH --target tui)"] --> Bridge
  Shared["client/shared/ + client/components/"] --> App
  Shared --> Tui
  Bridge --> Server["server/ (dsh-nsh-server)"]
  Remote["Android and paired devices"] -->|"HTTP and WS :4820"| Server
  Server -->|"API-only profile nsh"| Dsh["DeepSeek Harness"]
  Server -->|"3-protocol local gateway"| Providers["Anthropic Messages, OpenAI Chat, OpenAI Responses"]
```

## Workspace layout

- [Shared client](../client/shared/) owns state, protocols, translations and [commands](commands.md). [App](../client/app/) and [TUI](../client/tui/) own layout, navigation and input. Both render [native content blocks](../client/components/native/).
- The NSH Terminal handles emulation and keyboard input. Its [screen](../client/components/terminal/screen.tsx) forwards input, resize and incremental output to [ConPTY or Unix PTYs](../server/src/pty.rs).
- [dsh-native](../crates/dsh-native/) embeds the [server](../server/) for in-process requests and events. Paired devices use HTTP and WebSocket.

### Client and plugin boundaries

The [client registry](../client/registry/) loads [built-ins](../plugins/builtin/) by target. The [Cordis host](../client/inject/cordis.ts) scopes built-ins and [third-party extensions](extensions.md) to the selected device and engine process. Each receiving device authorizes third-party code locally.

[Native hooks](../server/src/inject/registry.rs) and [RPC services](../server/src/service/extensions.rs) link each plugin’s `server/` module. [Runtime helpers](../runtime/) include the browser agent and API-only overlay.

## Zero-config runtime lifecycle

Desktop and TUI use `DSH_HOME` if set, otherwise `~/.dsh-nsh`. Upgrades keep `~/.dsh` when only that directory contains NSH state or a profile.

**Add workspace → This computer → Import from DSH** or TUI `/workspace-import` previews the workspace registry and v4 session headers in `~/.dsh`. Desktop also accepts another data folder. Confirmation registers selected folders and copies missing chats and referenced attachments. Project files, accounts, provider settings and plugins stay in place.

1. [DSH compatibility](../server/dsh-version.txt) allows stable patch changes or changes to the final prerelease counter. An explicit `DSH_BIN` must match. Otherwise prefer a selected private update, compatible PATH or Desktop CLI candidates, then the managed runtime. A failed update restart restores the prior selection.
2. **Settings → Environment** selects Node.js, npm and pnpm individually for new terminals and the next start. Auto prefers compatible local tools. Desktop verifies managed Node with SHA-256 and pnpm with SHA-512 under `$DSH_HOME/dsh-runtimes/`. Private PATH entries apply only to child processes. The memory limit covers Node old-space.
3. Refresh [dsh.lock](../server/dsh.lock) with the engine pin. Offline builds embed Bun dependencies installed with scripts disabled. Online installation tries the pinned PyPI wheel then exact npm `@deepseek-ai/dsh`. Verify the archive and probe the staged CLI before publishing. For Android, `bun run prepare:android` packages the native PRoot launcher. Choosing to run locally downloads Ubuntu Base, Node.js, pnpm and the pinned npm release of DSH for the device architecture. The iOS device package embeds NodeMobile and DSH `0.3.0-rc.2` from [DSH Go](https://github.com/ccch1mneyyy/dsh-Go/tree/f23b35dda18a5b71d40b1e7041e072a34a5f3569) for in-process execution with JIT disabled.
4. Initialize `$DSH_HOME/profiles/nsh` with DSH base, Web and optional bundles. Preserve the user's `cordis.patch.yml`. Under the profile writer lock, remove incompatible bundles from `dsh.profile.bundles` while keeping dependencies installed for updates.
5. Apply the [API-only overlay](../runtime/api-only/cordis.patch.yml) last in normal and safe modes. It keeps loopback, auth, controllers and uploads, disabling HTML fallback and browser plugin routes. Rust reads the launch URL from private child stdout, exchanges `GET /?token=<tok>` for a cookie and opens `/api/remote.mux`. Shared hosts must advertise `apiOnly`.

## Security boundaries

- Loopback validation rejects any non-loopback `dsh` launch URL.
- The embedded Axum HTTP and WebSocket server requires `Authorization: Bearer <token>` and rejects requests that carry an `Origin` header.
- Workspace file reads verify canonical prefix containment and reject `..` traversal.
- Provider API keys live in `secrets.json` (`0600` permissions on Unix) and stay redacted from `state.json`, diagnostic exports, and share codes.
