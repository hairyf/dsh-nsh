# DS Bot

Install and enable [`ds-bot@0.5.0`](https://github.com/Fei-Craft/DS-Bot/tree/22a99ffa0f06482004e2a65cdf9ca346d528f2c5/ds-bot) on the selected DSH host. The adapter retains compatibility with `0.5.0-alpha.1`. The shell supplies the connected store, device/profile scope, compact layout flag and return-to-classic action.

Under **Models**, choose **Work directly** or **Router** for new Bots, apply the mode to eligible existing Bots after confirmation, and configure Worker models, thinking levels and profiles. New Bots inherit the team mode unless you make an explicit choice. Since alpha.5 the host controls Code mode. Under **Memory and learning**, select the break duration for opening a new part.

In a Router Bot's details, use **+** to start a Worker Session. Open **Workers** to inspect progress, approve requests, send follow-ups or stop work. While a Worker is active, select the conversation title to open the list directly. Group Workers appear in the group's details. The independent desktop and mobile clients manage their own release channels and pairing.

In a Bot’s details, use **+** to open a browser tab, side chat or start page. Local workspaces also offer files and terminals in Bot and group details. Drag tabs to reorder them. Closing the drawer keeps the tabs open. Changing conversations closes the tools and their terminals.

Open a Worker result in the conversation to inspect its files or answer a follow-up. Workspace images load through the current Bot session. Handle private key requests in the Bot conversation or the inbox for group requests.

Open **Settings → Providers → Google** for Gemini Live or **Settings → Providers → OpenAI** for OpenAI Realtime. Save an official API key, enable the provider and keep at least one chat model enabled. Return to **Live voice** to check the detected voice model and choose an input mode and voice. DS Bot selects its own realtime model. Direct calls require a compatible relay on the selected host. With an empty direct-message draft, press the waveform in the send position and grant microphone access. Tap the status bar below the conversation title to expand captions and controls. Review any transcript in the draft before sending. Live calls support spoken responses. To send a task to a Bot, add the transcript to the draft and send it manually.

Drop files on the conversation or composer, paste them, or choose files from the attachment menu. The app keeps attachments in memory for the current device and conversation and uploads them when you send.

Use **Settings assistant** to preview changes, select suggestions and confirm. Open **Announcements and updates** to review the current release or change the announcement preference. The 0.5.0 release includes seven highlights and a closing note in English and Simplified Chinese. NSH uses its native theme and settings links.

## Source and modifications

Copyright 2026 Fei2411 and the DS Bot contributors. This update adapts the [desktop and mobile changes since v0.4.15](https://github.com/Fei-Craft/DS-Bot/compare/v0.4.15...v0.5.0). See the [Apache License 2.0](LICENSE) and [NOTICE](NOTICE.txt) for the full upstream distribution.

This modified port combines code from `ds-bot/src/shared`, `ds-bot/src/client` and `mobile/src` with NSH components, types, storage and host transport. [shared/api.ts](shared/api.ts) adapts conversation ordering, avatar reference resolution and the palette’s turn matching and message jump identifiers. It requests current-part DSH projections. On desktop, open Bot search from the sidebar or press Ctrl+K (Cmd+K on macOS). Group search stays in the conversation header. Hover a message for its local date and time.

## Connection and scope

The NSH adapter posts `{endpoint, payload}` to `/api/bot` through `dsh/http`. It uses the host’s `state` revision and `chat`, `agent-chat` or `room-chat` pages. Sends use the active session or the group ID for rooms. Text drafts use NSH Storage keyed by device/profile and conversation. An unchanged draft retries with the same request ID during this run.

[apply.ts](apply.ts) exposes `bot.sessionIds()` in the App while `ds-bot` is active. [Notice subscriptions](notice/subscription.ts) track sessions by device. Run `nsh test plugins/builtin/bot/tests/conversation/bot.test.ts` from the repository root against an isolated store.

Details supports bot names, labels, instructions, models and main status, group names, notices, membership and the group task board (member summaries, notes, cancellation and history), fresh bot parts and new DSH agent sessions. Chat supports earlier pages and answering questions. A changed head cursor resets older pages. Chat polling pauses in the background. NSH manages device pairing and providers.
