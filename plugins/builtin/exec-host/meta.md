# Execution Host (`@deepseek-ai/dsh-client-ui-exec-host`)

- Upstream package: `@deepseek-ai/dsh-client-ui-exec-host`
- Adapted version: `0.4.0-rc.1` (from `server/dsh.lock`)
- License: Same as DeepSeek Harness (`@deepseek-ai/dsh`)

## Scope

- Desktop workspace provider registered via `app.workspace.provider` in [apply.ts](apply.ts). It offers SSH and Docker on desktop, plus WSL on Windows.
- Host Cordis patch (`nsh-exec-hosts`, `nsh-password-hosts`) and bundle enablement check registered via [registry.rs](../../../server/src/inject/registry.rs).
- Companion bundled plugins [exec-host-ops](../../../runtime/exec-host-ops/) (Docker and WSL file/search/Git RPCs via `ctx.execHosts.define`) and [remote-bash](../../../runtime/remote-bash/) (remote Bash tool routing on Windows) load with the host patch.
- SSH folder selection, file operations, search and transfers use native OpenSSH/SFTP. Git, port discovery and terminal sessions use separate SSH commands. DSH binds the execution host when chat tools need the workspace.
- Native transport lives in `server/src/ssh_workspace.rs` and `server/src/ssh_workspace/`. Client RPCs live in `client/app/features/ssh-workspace/`, with shared workspace identifiers in `client/shared/ssh-workspace.ts`.
