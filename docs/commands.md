# Commands and shortcuts

Both `client/app/app.tsx` and `client/tui/app.tsx` share the slash-command matcher in `client/shared/slash-commands.ts` and the remappable shortcut definitions in `client/shared/keymap-config.ts`.

## Slash commands

| Group | Commands |
| --- | --- |
| Session | `/new`, `/clear`, `/compact`, `/resume`, `/bg`, `/continue`, `/rename <title>`, `/recap`, `/rewind` (TUI), `/tree`, `/fork`, `/export`, `/copy [N]`, `/btw <question>` |
| Control | `/model [id]`, `/effort [level]`, `/thinking`, `/preset [id]`, `/permission [preset]`, `/plan [on\|off]`, `/goal [objective\|pause\|resume\|clear]`, `/timeline`, `/team [on\|off]`, `/vim`, `/lang [en\|zh-CN]` |
| Workspace | `/workspace`, `/terminal`, `/jobs`, `/panel [toggle\|zoom\|id]`, `/schedules`, `/devices`, `/init` |
| Diagnostics | `/trace`, `/context`, `/status`, `/cost`, `/tokens`, `/balance`, `/config`, `/doctor` |
| System | `/provider`, `/skills`, `/mcp`, `/plugin`, `/migrate [source]`, `/share`, `/settings`, `/setup`, `/features`, `/reload`, `/restart`, `/help`, `/tips` |

Prefix a prompt with `!cmd` to run a foreground shell command inside the active workspace. Prefix a prompt with `!!cmd` to attach `<bash-stdout>` to the conversation.

## Keyboard shortcuts

| Default key | Action | Scope |
| --- | --- | --- |
| `Mod+N` | Create a new session | Global |
| `Mod+K` | Focus session search | Global |
| `Mod+1..3` | Switch between Chats, Devices, and Features | App |
| `Ctrl+B` | Toggle the sidebar or the 9-tab TUI split panel | Global |
| `Alt+Z` | Zoom or restore the TUI split panel | TUI |
| `Ctrl+O` | Toggle verbose reasoning and tool output | Global |
| `Ctrl+T` | Open trajectory waveband and hotspots | Global |
| `Ctrl+A` | Open the subagents and Agent Teams panel | TUI |
| `Ctrl+P` | Toggle the context breakdown panel | Global |
| `Ctrl+Q` | Fold the goal and todo dock | TUI |
| `Ctrl+K` | Fold the active question panel | TUI |
| `Ctrl+Shift+E` | Toggle the fullscreen draft editor | Global |
| `Alt+R` | Continue the latest session | TUI |
| `Mod+,` | Open settings | Global |
| `Mod+/` | Show keyboard shortcuts and commands | Global |
| `Esc` | Dismiss the active overlay, editor, or sub-scene | Global |

## Headless server CLI

Run the unified Rust backend directly with `cargo run -p dsh-nsh-server -- <command>`.

- `serve [--host 127.0.0.1] [--port 4820] [--profile nsh] [--safe] [--auto-dsh]`
- `run <prompt>`
- `doctor`
- `safe`
- `migrate [claude-code|codex|omp|zcode|grok-build] [--dry-run]`
- `sessions`, `models`, `skills`, `mcp`, `capabilities`
