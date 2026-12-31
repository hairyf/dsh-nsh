# DS Bot

Install and enable [`ds-bot@0.5.0-alpha.5`](https://github.com/Fei-Craft/DS-Bot/tree/a6b1ddc1970853e5050a6460ee0ad70e2d690a94/ds-bot) on the selected DSH host. The adapter retains compatibility with `0.5.0-alpha.1`. The shell supplies the connected store, device/profile scope, compact layout flag and return-to-classic action.

Under **Models**, choose **Work directly** or **Router** for new Bots, apply the mode to eligible existing Bots after confirmation, and configure Worker models, thinking levels and profiles. New Bots inherit the team mode unless you make an explicit choice. On alpha.5 the host controls Code mode. Under **Memory and learning**, select the break duration for opening a new part.

In a Router Bot's details, use **+** to start a Worker Session. Open **Workers** to inspect progress, approve requests, send follow-ups or stop work. While a Worker is active, select the conversation title to open the list directly. Group Workers appear in the group's details. The independent desktop and mobile clients manage their own release channels and pairing.

## Source and modifications

Copyright 2026 Fei2411 and the DS Bot contributors. This update adapts the [upstream changes from alpha.1 to alpha.5](https://github.com/Fei-Craft/DS-Bot/compare/v0.5.0-alpha.1...v0.5.0-alpha.5). See the [Apache License 2.0](LICENSE) and [NOTICE](NOTICE.txt) for the full upstream distribution.

This modified port combines code from `ds-bot/src/shared`, `ds-bot/src/client` and `mobile/src` with NSH components, types, storage and host transport. [shared/api.ts](shared/api.ts) adapts conversation ordering, avatar reference resolution and the palette’s turn matching and message jump identifiers. It requests current-part DSH projections. On desktop, Bot search uses the main window’s top bar.

## Connection and scope

The NSH adapter posts `{endpoint, payload}` to `/api/bot` through `dsh/http`. It uses the host’s `state` revision and `chat`, `agent-chat` or `room-chat` pages. Sends use the active session or the group ID for rooms. Text drafts use NSH Storage keyed by device/profile and conversation. An unchanged draft retries with the same request ID during this run.

[apply.ts](apply.ts) exposes `bot.sessionIds()` in the App while `ds-bot` is active. [Notice subscriptions](notice/subscription.ts) track sessions by device. Run `nsh test plugins/builtin/bot/tests/conversation/bot.test.ts` from the repository root against an isolated store.

Details supports bot names, labels, instructions, models and main status, group names, notices, membership and the group task board (member summaries, notes, cancellation and history), fresh bot parts and new DSH agent sessions. Chat supports earlier pages and answering questions. A changed head cursor resets older pages. The host supplies updates by polling. Relay pairing, file transfers, approval and rich view cards, and provider administration remain outside this adapter.
