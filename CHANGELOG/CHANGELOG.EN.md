# Changelog

## v0.1.0-alpha.4
2026-12-31

### Features

- Reference other DeepSeek Harness conversations from the mention picker in the app and terminal.
- Customize the shortcuts for unified search and finding text in the current chat.
- Download original attachments and workspace files or open them in the system app from the desktop preview.
- Switch worksheets while previewing Excel and OpenDocument spreadsheets.
- Search chats, workspaces, files, settings and actions together with Ctrl+K.
- Press Ctrl+F in a chat to highlight every match and step through the results.
- Search workspace file contents and open a result directly at the matching line.
- New desktop and terminal installations use a separate data folder and let you import selected DSH workspaces with their chat history.
- Adjust the chat column width in Appearance and reset it to 760 pixels.
- Choose whether closing the desktop window minimizes to the tray, quits or asks each time.
- Show or hide the desktop window, start a chat, restart or quit from the system tray.
- Keep the computer awake during active runs with a new General preference.
- Create workspaces from local folders, new projects, SSH hosts or Git clones in one dialog.
- Open folders in running Docker containers as workspaces and run project tools in the selected container.
- Browse WSL distributions on Windows and open projects with tools running inside the selected distribution.
- The overview lists listening development ports for the active SSH workspace and refreshes them automatically.
- Choose and preview five interface text sizes, remembered on the current device.
- A skippable particle animation forms the app logo on first launch and respects reduced motion.
- The model setup heading now includes the app logo.
- Allow or reject a pending tool request from a native notification.
- Reply to supported questions one by one in desktop notifications.
- Track classic session progress and pending requests in mobile Live Activities.
- Follow Bot tasks in mobile Live Activities and open the corresponding mode and conversation from notifications.
- Choose which conversations and requests trigger alerts and whether to show message previews.
- Opt in to notifications for Supermesh sessions in settings.
- Edit and manage remote files over SFTP from the workspace file tree, with conflict checks before saving and deleting.
- Upload and download files and directories over SSH with progress, cancellation, retries and overwrite confirmation.
- The first mobile connection screen opens with particles forming the logo beside the welcome heading.
- macOS builds can now be signed and notarized, including the app in the update archive.
- iOS builds can now produce a signed App Store Connect IPA alongside the unsigned download.
- Open pairing in a dedicated full-screen scanner with a back button.
- Explore real desktop, phone and terminal interfaces on the new bilingual website.
- The download page recommends a build for your device and groups other platforms in a collapsible list.
- Install signed NSH client extensions from DSH plugin packages and manage publisher trust on each device.
- Check the publisher fingerprint and DSH NSH developer verification status before installing a client extension.
- Try a shared example session across the desktop, mobile and terminal demos on the website.
- The terminal wordmark animates into view on startup without blocking input.
- The download section now spans the viewport with slowly moving contour lines.
- The desktop demo now leads into three animated TUI benchmark figures from the product video.
- Scrolling now animates the product demos and download section while respecting reduced motion preferences.
- The website now runs the desktop and mobile client interfaces with their original dialogs and local sample data.
- Switch between Classic and DS Bot group chats in the desktop demo.
- The website now marks the first public version of DSH NSH as Preview.
- Build App and TUI extensions with the official NSH tools and shared TypeScript declarations.
- The three website demos now share all seven sample models and keep each session’s selection in sync.
- Use the extension API type declarations under the MIT license.
- Extensions can now share Cordis services and activate automatically when their DSH dependencies are ready.
- DS Bot 0.5.0-alpha.5 supports team work modes, Worker profiles and sessions, and a configurable break before a fresh conversation part.

### Bug Fixes

- Hide internal orchestration and browser presets from the app and terminal mode pickers.
- Label beta plugin versions as preview in the plugin list.
- Use Tab to enter folders and the arrow keys to navigate file suggestions in the composer.
- Correct the runtime name in Environment to DeepSeek Harness NSH.
- Browse and open SSH workspaces over native SFTP in the workspace dialog without starting the DSH execution host.
- Align icons, names and paths vertically in the mention picker.
- The provider selection link now sits centered below the DeepSeek sign-in button.
- On light backgrounds the launch particles form the rounded frame and chevron around a white D.
- The launch logo tracks the welcome heading when the window is resized or the animation replays.
- The app and terminal now recover stale DSH credential takeover locks automatically at startup and report active lock contention.
- Scan pairing codes in a live camera preview on mobile.
- Phones now discover nearby iroh computers directly and load the synced session list as soon as access is granted.
- DSH Remote now keeps signed-in NSH desktops online and lets phones open their sessions after desktop approval.
- Use a continuous Android camera preview and higher-resolution frames to read dense pairing codes.
- Docker workspace errors distinguish an unavailable engine from missing permissions or an absent client.
- WSL workspaces show the actual startup error when a distribution cannot mount its disk.
- Workspace connection errors fit on one line with full details on hover.
- Align the remote folder browser and move its navigation and folder actions to the footer.
- The folder selector shows connection progress until the first remote listing is ready.
- Keep model names readable in the single-row mobile composer toolbar.
- Pair the standalone DSH link plugin using correctly oriented QR codes.
- Restore iroh pairing, session reuse and negotiated compression in the standalone DSH link plugin.
- Start the terminal on the launchpad by default and let an empty session return to it.
- Use Ctrl+A, Ctrl+C and Ctrl+V to select, copy and paste text in the terminal prompt.
- Show the built-in workspace name in the selected terminal language.
- Show the provider and model once in the terminal using their display names.
- Terminal dictation uses the configured recognizer and shows microphone levels and setup errors.
- Scroll terminal command lists with the mouse wheel while keeping keyboard selection in sync.
- Simplified the website navigation and locked both the home and download pages to the dark theme.
- Removed the workspace and plugin overview from the homepage.
- Moved the DSH NSH logo below the platform heading and removed the separate footer.
- The website demo keeps the sidebar controls for new chats, schedules, plugins, devices and settings visible but inactive.
- The homepage now renders the metallic D as a scalable SVG with the same finish and perspective.
- The metallic DSH NSH logo fades into place on the homepage and stays still when clicked.
- The homepage particle ribbon flows continuously through pointer movement, clicks and taps.
- The website now scrolls when the pointer is over the embedded desktop or phone demo.
- Keep the platform download section steady as the website scrolls.
- Local DSH startup now shows the current stage and elapsed time and allows slow profiles to finish while loading progresses.
- Windows plugin updates can now proceed when another plugin has an unchanged native dependency open and identify the file to close if a replacement is blocked.
- Switching plugins in API-only mode no longer fails when the web-only dsh-taiwind stylesheet provider waits for browser services.

### Refactoring

- The local DSH engine now serves only the API in normal and safe mode, and Environment no longer offers a Web client launcher.

## v0.1.0-alpha.3
2026-12-30

### Breaking Changes

- Change the DSH NSH license from MIT to GNU AGPL v3.0 only
- Local sessions now require DSH 0.4.0-rc.x and use 0.4.0-rc.1 for private installations.

### Features

- Control computer use animations on the connected device
- Move the overview and workspace controls into the title bar and keep search accessible in narrow windows.
- Navigate between the main conversation and subagents with breadcrumbs. Hover to read a truncated title.
- Automatically check installed plugins for compatible updates and preserve their enabled state when updating.
- Resume interrupted releases by building only missing platforms from the original tag.
- Manage individual bundle components from plugin details with localized names and descriptions
- Enable Computer use from Plugins and automatically start available window and pointer feedback
- Review change requests from the sidebar and configure GitHub and GitLab hosts in plugin settings
- Create and restore Git worktrees for sessions and choose whether to keep them after archiving
- Open SSH workspaces with a key or password and let the assistant edit files and run commands on the server.
- View the app version, credits and third-party licenses in About DSH NSH
- Choose whether to receive preview releases in update settings
- Review release notes at startup or check for updates manually from About
- Update local DSH from the sidebar, changing only the patch number for stable builds or the final counter for prereleases.
- When the installed DSH is incompatible, choose a private compatible version or switch versions and retry.
- With CLI kernels enabled, idle conversations now show their kernel icon in the sidebar even before you reopen them.
- Show the five official recommendations first with an Official badge.
- The Recent activity menu can hide other workspaces or just the default workspaces and remembers both choices.
- Classic chat turns pastes of 5,000 or more UTF-16 code units into text attachments and lets you move up to 25,000 units back into the editor.
- Classic chat replaces Edit and resend with a Rewind button that removes the selected prompt and subsequent conversation and returns the prompt to the composer.
- When rewinding a conversation, you can preview affected workspace files and restore them from local snapshots.
- Rewinding a pending steering message withdraws it and later steering messages while the current reply continues.
- The terminal attaches pastes of 5,000 or more UTF-16 code units as text files and lets you press Alt+T to edit up to 25,000 units in chat.
- In the terminal, use /rewind or press Esc twice to rewind the current conversation, preview file changes before restoring them, or withdraw queued steering messages.
- Zoom the desktop interface with Ctrl + and Ctrl − or Command on macOS, and reset with Ctrl or Command 0.
- Choose Router mode and a Worker model when creating or editing a DS Bot.
- Choose Layered code mode in DS Bot when the host supports it.
- Dismiss event alerts directly in the DS Bot inbox.
- Reopen a side conversation from Overview or the terminal side panel and continue it after restarting DSH.
- Rename, copy the ID of, or archive a side conversation from Overview, with confirmation before stopping active work and an option to undo the archive.
- Resume a paused message queue from an empty composer in the app or terminal.
- Rename a project, add folders and choose its main folder in the sidebar.
- Choose a shared auxiliary model or set models and reasoning effort for individual tasks.
- Use the last saved agent team mode for new sessions.
- Pause or resume global processing from the Supermesh Action Center.
- Retry failed tickets from Supermesh ticket details.
- Unsubscribe a Supermesh ticket or all linked tickets from a topic.
- Reevaluate eligible Supermesh triggers using the current routing rules.
- Add plain folders to Supermesh projects and review their results without Git merge controls.
- Preview code attachments and Mermaid source in the native editor on Supermesh result pages.
- The composer shows session-wide turns, completed steps and generation speed after the first step.
- The plugin list now shows an alpha or beta label beside the name when the installed version is a prerelease of either type.
- Drop local files into the classic chat or its message box to attach them to the current draft.
- Preview sent documents, draft attachments and workspace files directly from chat, including Chinese Word documents, spreadsheets and slides.
- Open document attachments from terminal chat history in the side panel and press Esc to return to your draft.
- Preview documents, tables and archive entries in the terminal workspace panel and return to the file list with Esc.
- Drop local files and folders onto the desktop file tree to import them into a workspace directory.
- Choose automatic handling, inline preview or the system default app for session file links on desktop.
- Use the desktop file tree’s context menu to create, rename, delete, copy and paste files and folders.
- Drop local folders into a chat to send path references alongside files and images.
- Click a draft file in the terminal to preview it in the side panel before sending.
- Browse personal and system skills, search by name or description, and read their instructions.
- Search the skill market and install skills into your user directory from the market or a local folder.
- Add, edit and enable skills.sh or SkillHub sources in the skill market.
- Customize app shortcuts in Preferences, see conflicts as you record and reset individual shortcuts or all of them.
- Switch between plugins and skills from the tabs at the top of the Plugins page.
- New skill opens a chat in the current workspace with /skill-creator ready to edit and preserves your previous draft.
- Import multiple skills at once from a public GitHub repository or subfolder while preserving existing skills.
- Preview a skill’s full SKILL.md in the marketplace before installing it.
- Select multiple user skills to enable, disable or uninstall them together.
- Installed and repository skill lists show eight items per section by default and expand to show all search matches.
- Browse imported repositories and search their skills by repository address, name or description.
- Disable and re-enable shared user skills in DSH while keeping their original files available to other tools.
- Remove an imported skill repository from this device after reviewing its full list of skills, including disabled ones.
- Open the source of an imported skill repository on GitHub from the Repositories tab.
- Use /skill-creator in a managed local DSH session to create, refine, and test skills.
- Repository imports show download size, elapsed time and progress by stage, with one-click retry after a failure.
- Imported skills from the same GitHub repository now share one searchable owner and repository heading across branches and folders.
- The skill marketplace shows eight results per source and fetches the next page only when you expand that source.
- Settings now lists Execution under Runtime in the sidebar and compact directory.
- Execution settings group models, permissions and personal instructions into cards with separate labels for each model and reasoning level.
- Sidebar sections and full recent history expand and collapse smoothly without overlapping labels, with a text-only control for showing more conversations and instant changes when reduced motion is enabled.
- Open plugins, skills and connectors beside the DS Bot sidebar and return to your chat with your draft intact.
- General, Appearance and Shortcuts now use grouped cards with dividers and compact controls that fit the selected value.
- Provider connection tests now use the shared model picker to search models by name or ID.
- Execution settings use the chat picker to search by model or provider and choose reasoning effort for supported models.
- Open the Connectors tab alongside Plugins and Skills to manage official connectors and custom MCP servers in one place.
- Browse seven official connectors with their original previews, install a version matching the connected DSH runtime, and manage sign-in and activation.
- Add and edit MCP servers in a dialog that keeps your draft when you retry loading the configuration.
- Select MCP servers from other apps in the import dialog, retry a failed scan and review each import result.
- Test a saved MCP connection from its details and see the number of tools it provides.
- Review the local commands an MCP server will run before saving, enabling or importing it.
- Usage statistics in Settings shows token trends, requests and cache hit rates by model or provider for the selected device and time range.
- Environment settings now group runtime diagnostics, network and memory, and toolchain options into divided rows with a consistent mode picker.
- Hover over the Connected badge in Environment to see the server address.
- In Auto mode, switch individual tools to managed versions and keep the current source until installation succeeds, with automatic management when no compatible system version exists.
- Find archived chats in Settings by project, title or directory and sort them by name, creation time or last update.
- Restore an archived chat to the sidebar directly from Settings.
- Delete archived local chats individually, by project or all at once after confirmation.
- On desktop, click a local archived chat title to open its session data folder.
- Execution settings now show chat permissions above the model settings.
- Pin or unpin classic sidebar shortcuts per device and open or restore hidden items from More.
- Add Cloudflare Quick Tunnel (with on-demand verified cloudflared download) and custom HTTPS/WSS or TCP tunnel QR pairing across desktop and mobile.
- Add built-in iroh P2P and relay QR pairing with persistent public-key identity, automatic NAT traversal, and seamless network switching.
- Switch pairing links and LAN discovery protocol from dshgo to dnsh and rename the TUI npm workspace to packages/dsh-nsh.
- Add the pure-JS dsh-nsh-link DeepSeek Harness plugin with sidebar entry, main Devices panel, iroh P2P, tunnel pairing, and OIDC release workflow.

### Bug Fixes

- Use the same DSH baseline for new online and offline installations.
- Disable incompatible plugins before starting the local DSH engine and keep them available for compatible updates.
- Match the onboarding whale to the light or dark theme and center the Windows sign-in label.
- Use the system language on first launch and remember manual language changes
- Keep plugin availability and native entry points in sync with changes made in DSH
- Align plugin icons and keep component switches beside titles with status underneath
- Restore distinct theme colors for change requests, checks and plugin status indicators
- Fix Windows computer use and native module loading when running DSH from another drive.
- Show conversation errors inline only once in the app.
- Limit toast details to one line with an ellipsis.
- Tighten the spacing between component titles and their status in plugin details
- Hover over a desktop toast to read the full message.
- Show plugin component status to the left of the switch on desktop
- Change requests & worktrees is disabled by default and can be enabled from its actions menu in the plugin list.
- Use the compact layout in desktop windows narrower than 900 pixels
- Keep the TUI README in sync with the project README and load images and links from GitHub
- Retry local startup once if the Windows runtime exits with an access violation and show the exit code if it crashes again.
- Fix DS Bot and other plugin installs by selecting the newest compatible version before confirmation.
- Quote chips now line up with the message input in DS Bot main and side chats.
- Removed the default chat bubble and its gap so recent conversations align with the sidebar edge and workspace conversations align with the folder name.
- On wide screens, the registry selector sits beside the plugin input with a gap between the two controls.
- Fade the plugin installation dialog and its backdrop in place.
- Plugin groups show up to eight entries before offering to expand the list.
- The plus button fills in the plugin name and Install checks the package and installs the verified version in one step.
- Plugin installation progress and results show the package and version once, without a separate source line.
- The registry selector wraps below the package field on narrow screens so the field uses the full width.
- Sidebar groups place New chat to the right of the more actions menu.
- Keep the backdrop stationary when opening a Forge review or the Supermesh graph, and skip the backdrop on the full-screen mobile plugin update page.
- Align workspace session icons with the folder icon so titles line up with the workspace name.
- Recent sessions reserve the same icon column as workspace sessions so titles stay aligned when kernel icons appear.
- The kernel name and chat title now share the same text style with a smaller gap.
- Recent activity shows its menu button on hover and opens the same menu on long press.
- Fix Supermesh installation failing when pnpm blocks the protobufjs build script.
- Local startup now recovers stale empty credential locks and shows the cause and retry options in the app and terminal when it fails.
- About now shows the version and update actions at the top, with padded link groups that stack on narrow screens.
- Settings now labels the About entry with an information icon on desktop and mobile.
- Hovering a plugin now highlights its configuration badge together with the name and description.
- Terminal setup and settings now show values and checkboxes beside their labels.
- Terminal setup shows model refresh results and keeps the cursor on the refresh action.
- The terminal model picker now shows loading and failure states and lets you retry in place.
- Terminal command suggestions, session lists and pickers now use native selection highlighting.
- Terminal help now has separate tabs for commands and keyboard shortcuts.
- Terminal plugin management uses native trust checkboxes and action buttons.
- Terminal startup recovery uses native buttons for installation, retry and safe mode.
- Terminal questions now use native controls for multiple selections and folding.
- Terminal reasoning, image previews, background job groups and to-dos now use native disclosure controls.
- Terminal timeline markers display prompt previews in native tooltips.
- Clickable status fields and image zoom controls now use terminal buttons.
- Keep the workspace toggle and open panel available when resizing the desktop window.
- Show terminal hints correctly when hovering over image attachments and send controls.
- Terminal side panels use native menus and selection highlighting.
- The terminal kernel picker now distinguishes network failures from signed-out accounts and retries only the affected CLI.
- Full-text searches now retrieve matching conversations from the DSH 0.4 search index, including archived sessions.
- Code review now identifies the missing GitHub or GitLab CLI and explains how to sign in.
- DS Bot notifications and inbox entries now distinguish replacing a secret from adding one.
- Rewind now reopens the original conversation after a DSH restart and avoids creating an extra blank session.
- Resuming a saved conversation after restarting DSH keeps messages and controls on the original session.
- Bot and group avatar uploads now keep the editor open while you choose a photo in the system dialog.
- You can now import photos into the avatar library from Bot and group settings and select them as avatars.
- You can now switch recognition services when a cloud-only DSH host cannot use your saved language.
- Voice input settings describe local fallback only when the DSH host offers both DeepSeek and SenseVoice.
- Side questions now use DSH 0.4’s isolated fork so they cannot run the main conversation’s queued messages.
- Enable image input by default for newly added DeepSeek models.
- Show background job descriptions and keep foreground commands out of the job list.
- Supermesh distinguishes workers waiting for a reply from workers that ended a turn without reporting.
- Supermesh retries reads after a brief interruption and clears cached panel data when switching devices.
- Supermesh shows which message and settings sections can expand or collapse.
- Installed plugins now use the actions menu for enabling and disabling, so the plus button only appears for plugins available to install.
- Hovering over the Update chip for a plugin now shows a hand cursor.
- The plugin update dialog now centers the spinner and status message while update details load.
- DS Bot keeps the message box visible while chats sync and lets you draft a reply for the selected session.
- DS Bot now appears before Supermesh in the recommended plugins list.
- DS Bot now uses the classic chat divider and resize handle, keeping messages and the composer clear of the details panel.
- Windows offline builds can now archive the DSH runtime with GNU tar on a drive-letter path.
- Click a past attachment or a file link in a reply to preview it in the chat sidebar and retry a failed load without leaving the conversation.
- Pressing Escape in a DS Bot task note keeps the draft and the details panel open for later editing.
- Dragging files over a conversation highlights the composer and dropping them adds them to the current draft.
- The desktop window can now be dragged by its title bar while the local runtime starts or recovers from an error.
- During local DSH setup, npm reuses cached dependencies and reports package counts as it resolves and installs them, with a ten-minute timeout for stalled installs.
- DSH 0.4 automatically disables older DS Bot releases that rely on the removed session history API and keeps compatible updates available.
- Plugin installation and updates now verify the replacement in isolation so a failed operation preserves other installed plugins.
- You can retry a failed plugin update even when the package temporarily disappears from the runtime inventory.
- Local DSH repairs missing or mismatched plugin packages before startup and plugin changes.
- Removing a local plugin now respects DSH peer dependencies and works for disabled plugins too.
- DSH 0.4 automatically disables Supermesh versions that call the removed workspace status API.
- Keep the entire plugin or skill card highlighted when the pointer moves over its controls or menu.
- The skill repository import dialog now fits its contents, removing the extra space above the action buttons.
- The Skills page now lists system skills from the active DSH installation even before you open a session.
- Retry loading system skills while continuing to browse and manage personal skills.
- Installed and marketplace skill details hide YAML headers and file paths and limit summaries to three lines.
- Incompatible plugins appear dimmed without a card hover highlight in Market and Installed, while Update stays fully visible and clickable.
- Repository imports now allow slow downloads to continue while data is arriving and report stalled transfers separately.
- Remember the interface mode for each device and return to Classic on startup when a mode plugin is unavailable.
- The Shortcuts entry in Settings now uses the Command (⌘) icon in both desktop and compact layouts.
- The plugin group previously called DSH NSH Adapted is now called Native integrations.
- Execution settings hide the unused translation model selector.
- Removed the Connectors entry from the settings sidebar and compact directory.
- Plugin cards now show a switch for installed plugins that support toggling, replacing the Disabled badge and menu actions.
- Bot workspace, model, and memory settings now use the same divided rows as Execution, with selectors beside their labels on desktop and below them on phones.
- Bot settings now use compact, theme-aware dropdowns for the team folder and default model, with model and provider search in the shared picker.
- Provider and environment settings now use the same compact, borderless dropdowns as Appearance.
- Classic and DS Bot conversations now use native fades at the top and bottom when more messages lie beyond the visible area.
- After a managed DSH upgrade connects successfully, NSH removes unused older runtimes and the empty legacy update directory.
- Auto mode now searches for compatible tools across PATH and detects pnpm correctly when NSH starts in a Bun project.
- Archive settings now check deletion support before showing delete controls and ask for confirmation again when retrying failed chats.
- The DS Bot sidebar now aligns the Plugins, Inbox and New chat icons and gives them matching visual sizes, hover effects and click areas.
- Settings on phones and narrow windows now place wider controls below their descriptions while keeping compact switches beside their labels.
- Usage figures and cache details now wrap to fit the available space in Settings.
- Archived chat filters and actions now wrap on narrow screens so dates and times stay visible.
- Provider status labels, endpoint controls and model fields now move to a new line when space runs short.
- Recent activity now excludes inactive empty chats, archived conversations, sub-sessions and DS Bot chats while keeping active turns and the full history of regular projects.
- Wrap skill and connector actions on narrow screens and hide the library tab icons when the labels need more space.
- Keep schedule actions and long workspace names within the editor on narrow screens and at larger text sizes.
- The MCP import dialog now separates servers and shows configuration files, executables and project folders as compact paths you can copy in full.
- The personal instructions editor again spans the full width below its description, with Save aligned to the right.
- Show the classic chat header’s New chat button only on mobile devices, including tablets.
- Diff summaries in reviews, chats and the terminal hide line counts when both totals are zero.
- The Overview menu now shows Review without an extra Session label.
- Desktop Overview now appears only in the active conversation and closes when you switch conversations or start a draft.
- Overview slides in from the right as the conversation makes room, uses spare space on wide screens and opens as a popover in narrow panes.
- Move the desktop DS Bot Back to Classic action into a compact chip next to the sidebar toggle in the title bar.
- Show Go to DS Bot with the blue Bot icon beside the sidebar toggle across classic desktop pages.
- Group DS Bot sidebar plugins under More when shortcuts exceed two, keeping schedules, settings and the device directly accessible.
- Keep Plugins in the classic sidebar and show More inside its row on hover or directly on touchscreens.
- Use solid pins for pinned sidebar shortcuts and outline pins for hidden shortcuts.
- Hide other workspaces by default under Recent activity and remember when you turn the option off.
- Show session status on the left and distinguish pending questions, approvals and failures from active work.
- Shorten the Chinese expand and collapse labels in Recent activity.
- Use a compact text summary icon for Overview that matches the adjacent workspace icon.
- Show DeepSeek Harness DSH as a single heading in Environment settings.
- Keep draft file and folder cards compact and let longer names wrap onto a second line.
- Use a folder with a magnifier, a refresh arrow and a nested list for the file toolbar actions.
- SSH workspace entry and shortcut now follow the Execution Host plugin's enabled state.
- Delayed SSH reconnect results no longer hijack the active conversation or show stale dialogs.

### Performance

- Reopening a recent Classic or DS Bot conversation shows cached messages while the latest replies sync.
- Reopening a conversation now restores task progress and file cards immediately so messages stay in place during sync.
- Reopening a conversation keeps its Forge worktree controls in place while the latest status loads.
- Returning to a desktop conversation restores its recent browser actions while the browser reconnects.

### Refactoring

- Automatic update checks and preview releases are now in Settings → About alongside the update controls.
- Settings now groups General, Appearance and Shortcuts under Preferences on desktop and mobile.
- The DS Bot settings group is now called Bots and still appears in searches for DS Bot.
- Shorten the archived chats label and page title to Archived.
- Replace the remote Python helper and custom mux with DSH's execution-host daemon and native OpenSSH PTYs.

### Maintenance

- Prepare bilingual release pull requests and credit contributors on GitHub.
- CI now identifies affected tests and reports shared NSH dependency errors before App and TUI tests start.
- Nightly tests on five App platforms and three desktop terminals skip commits that already passed a nightly run.
- The Packages workflow builds all 18 targets weekly and lets contributors select a platform, package family and CPU architecture for manual builds.
- TUI platform tests now use the same GitHub runner images as the release builds, including macOS 26 on Apple Silicon.

## v0.1.0-alpha.2
2026-12-28

This release includes 5 changes.

### Features

- Check for terminal updates with /update and install with dnsh update
- Download app updates from the title bar and restart when ready
- Publish bilingual release notes and downloads grouped by operating system
- Install Android updates through the system installer and open iOS releases in the browser

### Bug Fixes

- Fix desktop, TUI and Android startup with NSH 0.11.1

