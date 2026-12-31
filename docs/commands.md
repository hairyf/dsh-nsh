# Commands and shortcuts

## Slash commands

Type `/` in the composer to see available commands. Try `/new`, `/resume` or `/rename <title>` for sessions, `/model` and `/effort` for the active route, and `/status` or `/doctor` for diagnostics. Availability depends on the client, host and enabled plugins. See the [command catalog](../client/shared/commands/catalog.ts).

`!cmd` and `!!cmd` run in a separate local shell session. Output stays out of the model conversation.

## Keyboard shortcuts

`Enter` sends and `Shift+Enter` inserts a line break. In the App, use `Cmd` for `Mod` on macOS and `Ctrl` elsewhere. See [all default bindings](../client/shared/keymap-config.ts).

| Action | App | TUI |
| --- | --- | --- |
| Search | `Mod+K` unified, `Mod+F` in chat | `Ctrl+R` input history |
| Sessions | `Mod+N` new chat | `Alt+R` resume, `Ctrl+A` dashboard |
| Navigation | `Mod+1` chats, `Mod+2` devices, `Mod+4` features | `Ctrl+P` context, `Ctrl+T` trajectory |
| Sidebar | `Mod+B` toggle | `Ctrl+B` cycle focus, `Alt+Z` zoom |
| Settings and help | `Mod+,` settings, `Mod+/` shortcuts | `/settings`, `/help` |

In TUI chat, `Ctrl+O` expands reasoning and tool output, `Ctrl+E` shows all loaded rows, `Ctrl+K` folds questions and `Ctrl+Q` folds tasks. Use `Ctrl+Shift+E` to expand the draft or `Ctrl+G` for an external editor.

## Headless server CLI

Run the [Rust backend](../server/src/main.rs) from the repository root.

```sh
cargo run -p dsh-nsh-server -- doctor
cargo run -p dsh-nsh-server -- serve --host 127.0.0.1 --port 4820 --profile nsh --auto-dsh
```

Other subcommands include `run <prompt>`, `safe`, `migrate [source] [--dry-run]`, `sessions`, `models`, `skills` and `mcp`.
