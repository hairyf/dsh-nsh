# Rewind

The native message action follows [dsh-rewind 0.30.1](https://github.com/SiriLee/dsh-rewind/blob/9819e6f3716bced14d7def3bb202a0b376088acc/docs/contracts/engine-v1.md). The Rust service binds previews to the active session and restores local files. DSH owns the write hooks and conversation surface. External hosts can also provide the upstream v1 engine.

On DSH 0.4.0-rc.1, the native preview uses [SessionController.resolveAgent](https://github.com/deepseek-ai/deepseek-harness/blob/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/api/session-controller/src/index.ts) to reopen a saved session after a Host restart. A commit requires the session to be active and its head to match the preview.
