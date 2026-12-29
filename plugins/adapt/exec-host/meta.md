# Execution Host (`@deepseek-ai/dsh-client-ui-exec-host`)

- Upstream package: `@deepseek-ai/dsh-client-ui-exec-host`
- Adapted version: `0.4.0-rc.1` (from `server/dsh.lock`)
- License: Same as DeepSeek Harness (`@deepseek-ai/dsh`)

## Scope

- Desktop SSH workspace provider registered via `app.workspace.provider` in `plugins/registry/app.ts`.
- Host Cordis patch (`nsh-exec-hosts`, `nsh-password-hosts`) and bundle enablement check registered via `plugins/registry/native.rs`.
- Companion bundled plugin `plugins/internal/remote-bash/` enables remote Bash tool routing on Windows when Execution Host is active.
- Generic SSH transport remains in `server/src/ssh_workspace/` and `client/shared/ssh-workspace.ts`.
