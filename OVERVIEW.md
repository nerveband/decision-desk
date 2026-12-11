# Decision Desk for Paseo

Decision Desk turns Paseo into a cross-platform personal decision desk and unified inbox across iOS, Android, web, and desktop.

## What it does

Decision Desk brings together active Paseo work threads, staged outgoing drafts, unified inbox messages, open loops, daily briefs, and calendar holds in one native Paseo workflow:

- Five cross-platform workbench views that adapt seamlessly to phone, tablet, and desktop: Split (with draggable column dividers and optional 3-Column live chat dock), Swipe Triage Deck, Kanban Board, Bento Card Grid, and Spatial Drag-and-Drop Canvas with editable sticky notes and auto-saved named layouts.
- Live agent conversations via `AgentChat` inside the card, in a wide minimizable floating overlay with a persistent corner pill, or docked in a resizable 3rd column, plus right-click / long-press quick action menus and rebindable Decision Desk keyboard shortcuts.
- Needs you decisions with a one-line refresher, a clear decision question, word-for-word outgoing drafts, deterministic draft hygiene checks, rotating circular working animations that lock Approve while a thread is running, and thumb-reach Approve, Edit, and Dismiss controls.
- Unified Inbox view rendering sanitized HTML emails and staged drafts inline inside Paseo's sandboxed `HtmlFrame` with remote tracking beacons blocked, plus one-tap Start task, Draft reply, and Archive email (Done, Waiting, or Dismiss) signals.
- Top-bar search across threads, clients, drafts, and tags; a searchable Clients quick-filter button with one-tap client re-tagging for mistagged threads; and an in-place Customize sheet for per-thread visibility, tags, default chat mode, calm workspace row badges (drafts, decisions, and overdue only by default), earned-presence in-chat banners, and sidebar counter preferences.
- Optional standalone PWA companion (**Settings > Plugins > Decision Desk > PWA**, off by default): serves an installable mobile-first Decision Desk web app on loopback (`127.0.0.1`) with its own manifest, icons, Service Worker offline snapshot cache, and optional token gate for HTTPS reverse proxies, alongside first-class compatibility inside Paseo's built-in PWA.
- Embedded live conversations via `AgentChat` for both worker threads and your orchestrator agent without leaving the desk, plus responsive single-column focus at narrower desktop widths.
- Paseo-wide integration through workspace panels (`Decision Desk`), agent panels (`Inbox & Draft`), scrolling chat footer cards, composer pills, a native composer attachment source (`Inbox & Decisions`), sidebar header badges, an optional client-grouped sidebar view, workspace row badges, Command Center commands, keyboard shortcuts, and the `/desk` slash command.
- Two optional themes: Glasshouse Paper (light) and Glasshouse Charcoal (dark).

## How it works

The plugin server runs inside the Paseo daemon, reads active Paseo agents and workspaces through the Paseo SDK, and optionally merges read-only local feeds configured on your host. Every decision action (Approve and close, Approve and wait on reply, Edit, Dismiss, Start task, and Draft reply) sends a structured `[Decision Desk]` prompt only to your configured orchestrator Paseo agent (`role=orchestrator` by default) using queued delivery. The plugin does not send email, chat messages, or calendar invitations directly.

## Setup

Decision Desk works immediately with live Paseo agents and workspaces on macOS, Linux, Windows, web, iOS, and Android running Paseo 0.19.0 or later. No external accounts, tokens, or downloaded software are required.

To connect optional local read-only feeds (such as an inbox feed, staged decisions, open loops, calendar proposals, briefs, or a local refresh command), configure paths in **Settings > Plugins > Decision Desk > Data feeds** or create `~/.config/decision-desk/config.json` on the daemon host. Development commands and JSON schemas are documented in the repository README.

## Data access, permissions, and limitations

- Reads Paseo agents and workspaces on the connected host and watches only the local file paths explicitly configured in host settings or `~/.config/decision-desk/config.json`.
- When you send an action, attach an inbox item through the composer attachment picker, or interact with an embedded `AgentChat`, the text you submit is sent to that Paseo agent's configured provider just like any normal Paseo prompt.
- HTML previews render inside Paseo's sandboxed `HtmlFrame` with an empty network CSP (`csp: {}`), blocking remote scripts, storage, navigation, and external tracking images.
- Archiving a Paseo agent always requires an explicit confirmation dialog.
- The optional standalone PWA companion is disabled by default, binds strictly to loopback (`127.0.0.1`), validates mutation origins and payloads, and supports an optional HttpOnly cookie / Bearer access token for HTTPS reverse proxies.
- Does not download or install external software at runtime.
