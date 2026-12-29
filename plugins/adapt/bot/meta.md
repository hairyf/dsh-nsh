# DS Bot

For DSH `0.4.0-rc.1`, install and enable [`ds-bot@0.5.0-alpha.1`](https://github.com/Fei-Craft/DS-Bot/tree/e99f72050f7f09212f3249448b57c095795c8f14/ds-bot) on the selected host. This release adds Router and Layered mode for the new DSH runtime. The shell supplies the connected store, device/profile scope, compact layout flag and return-to-classic action.

Choose **Work directly** or **Router** when creating a Bot with a built-in model. Changing work mode in an existing Bot's settings starts a new conversation part after confirmation. The Worker model follows team routing unless you select a model or local agent for this Bot. Router profiles and Worker session history are managed in DS Bot.

## Source and modifications

Copyright 2026 Fei2411 and the DS Bot contributors. The upstream source is [DS Bot at e818174f1](https://github.com/Fei-Craft/DS-Bot/tree/e818174f1d48b06150989ee21239c2ed5bf05e66). Its [Apache License 2.0](LICENSE) and [upstream NOTICE](NOTICE.txt) are reproduced here. The notice covers the upstream distribution; not every third-party component it lists ships with this adapter.

This is a modified port, not a standalone copy of the DS Bot apps. The adapter combines code from `ds-bot/src/shared`, `ds-bot/src/client` and `mobile/src` with NSH components, types, storage and host transport. In particular, `api.ts` adapts conversation ordering, avatar reference resolution and the palette’s turn matching and message jump identifiers. It requests current-part DSH projections instead of using the desktop app’s in-memory session feed. The host retains its conversation area. On desktop the adapter reuses the main window’s top bar with Bot search rather than creating a second window frame.

## Connection and scope

The NSH adapter posts `{endpoint, payload}` to `/api/bot` through `dsh/http`. It uses the host’s `state` revision and `chat`, `agent-chat` or `room-chat` pages. Sends use the active session or the group ID for rooms. Text drafts use NSH Storage keyed by device/profile and conversation. An unchanged draft retries with the same request ID during this run.

Run `nsh test plugins/adapt/bot/bot.test.ts` from the repository root. The test mounts the native root against an isolated store, not a live team.

Details supports bot names, labels, instructions, models and main status, group names, notices, membership and the group task board (member summaries, notes, cancellation and history), fresh bot parts and new DSH agent sessions. Chat supports earlier pages and answering questions. A changed head cursor resets older pages. The host supplies updates by polling, not token streaming. Relay pairing, file transfers, approval and rich view cards, and provider administration remain outside this adapter.
