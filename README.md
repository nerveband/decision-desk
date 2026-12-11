# Decision Desk for Paseo

A calm, cross-platform decision desk and unified inbox plugin for [Paseo](https://paseo.sh) (`id: decision-desk`) that runs on desktop, web, tablet, iOS, and Android.

Inspired by **Ramp's Glass** interface and other calm inbox and canvas tools, with several new ideas bolted on for multi-agent work inside Paseo: resizable 3-column live chat, swipe triage, Kanban, Bento Grid, a drag-and-drop Spatial Canvas with sticky notes and auto-saved layouts, customizable shortcuts, and an optional standalone PWA companion.

![Decision Desk 3-column Split view with live agent chat](assets/decision-desk-desktop.png)

## Why it exists

When you run multiple AI agents alongside email, chat, and open loops, most of your time goes to hunting for context across tabs. Decision Desk pulls everything that needs your call into one quiet surface inside Paseo:

- **Decisions first, word-for-word:** Every item shows a 1-line refresher, the decision question, and the exact outgoing draft right above the buttons, plus deterministic hygiene checks before you approve.
- **One place for work and messages:** Read sanitized HTML emails (tracking pixels stripped inside Paseo's sandboxed `HtmlFrame`), staged drafts, Slack/WhatsApp/message feeds, open loops, daily briefs, and calendar holds side by side.
- **Steer live without losing your place:** When an agent is working, Approve locks automatically with a circular spinner while `Steer` opens the live `<AgentChat />` conversation right where you are.
- **Calm by default:** Workspace sidebar badges highlight only real drafts, explicit decisions, and overdue deadlines (no orange spam under every idle workspace), and the in-chat banner stays hidden while an agent is actively running.

## Mobile-first by design

Built purely on Paseo's cross-platform React Native UI kit (`requirements.paseo: ">=0.19.0"`) with `>= 44 px` tap targets, `>= 16 px` body text, zero horizontal overflow at `390 px`, safe-area padding for iOS standalone PWAs, and a sticky thumb-reach Approve / Edit / Dismiss bar on phones.

<p align="center">
  <img src="assets/decision-desk-mobile.png" alt="Decision Desk mobile view with sticky thumb bar" width="360" />
</p>

## Five ways to work through your queue

Switch views anytime from the top toolbar or keys `1` through `5`, and resize the Queue and Live Chat columns by dragging the dividers (double-tap a divider to reset):

| View | Shortcut | Best for |
| --- | --- | --- |
| **Split** | `1` | Reading full drafts and emails alongside your queue (plus optional 3-Column docked live chat) |
| **Triage Deck** | `2` | Fast Tinder-style swipe triage on phone or desktop (swipe right to approve, left to skip or archive, up to chat) |
| **Kanban** | `3` | Seeing Needs you, Working, Waiting, and Inbox lanes side by side with drag actions |
| **Bento Grid** | `4` | Scanning cards across clients or status in a responsive 1 to 4 column grid |
| **Spatial Canvas** | `5` | Freeform drag-and-drop planning with color-coded sticky notes and auto-saved named layouts |

### Spatial Canvas with sticky notes & auto-saved layouts

Drop color-coded sticky notes anywhere on the board, cluster cards by Client or Stage, and save named layouts (like `Morning Blitz` or `Client Weekly`) locally. Every move and note edit auto-saves cleanly with conflict protection.

![Decision Desk Spatial Canvas with sticky notes and auto-saved layouts](assets/decision-desk-canvas.png)

### Kanban board & rotating working state

Track all four live lanes at once. Running agents show a clear rotating circular spinner and switch their primary action to `Steer` so you never approve half-finished work by mistake. Right-click (desktop) or long-press (phone/tablet) any card or queue row for Quick Actions.

![Decision Desk Kanban board view](assets/decision-desk-kanban.png)

## Wide, minimizable floating chat & customizable shortcuts

Pop out any thread or your orchestrator into a wide, bright floating chat sheet (up to 94% screen width over a soft scrim). Click outside, tap **Minimize**, or press `Cmd+Shift+M` to collapse it to a live bottom-right corner pill without losing your scroll position or unsent draft.

![Decision Desk wide minimizable floating chat sheet](assets/decision-desk-floating-chat.png)

Decision Desk registers 18 scoped actions and keybindings (`J`/`K` next/prev, `A` approve, `E` archive/dismiss, `C` open chat, `M` / `Cmd+Shift+M` minimize/restore chat, `R` edit, `T` re-tag client, `.` quick actions menu, `N` start task, `/` search, `F` clients filter, `1` to `5` switch views, `Shift+/` shortcuts guide). Rebind any key in **Paseo Settings > Shortcuts** (search "Decision Desk"), or toggle single-key shortcuts on/off per device.

## Optional Standalone PWA Companion

Decision Desk works inside Paseo's built-in PWA automatically (just use **Add to Home Screen** or **Install App** on your Paseo URL).

If you also want a lightweight, Decision-Desk-only installable PWA with its own app icon and Service Worker offline snapshot cache, turn it on under **Settings > Plugins > Decision Desk > PWA** (disabled by default):

- Binds strictly to loopback (`127.0.0.1:6777`) so credentials never travel in cleartext over LAN.
- Ready to proxy over HTTPS via `tailscale serve` or any TLS reverse proxy using the optional masked access token and `Public HTTPS origin` setting.
- Mobile-first queue and detail navigation, offline snapshot fallback, and the exact same safe orchestrator-only approval flow.

![Decision Desk optional standalone PWA companion](assets/decision-desk-pwa.png)

## Deep Paseo integration

- **Full screens:** `Decision Desk` home screen and per-client spaces (`ClientSpaceScreen`)
- **Workspace & Agent panels:** `Decision Desk` workspace panel and `Inbox & Draft` agent panel
- **Composer integration:** `Draft ready` composer pill and `Inbox & Decisions` native attachment picker to pull live emails, drafts, or open loops into any prompt
- **Calm host surfaces:** Configurable sidebar counter, workspace row badges (`Drafts & overdue` by default, or `Off` / `All`), and earned-presence in-chat footer (`Drafts only` by default, or `Off` / `All`)
- **Commands & themes:** `/desk [inbox|briefs|calendar|waiting|start <task>|client]` slash command, Command Center entries, timeline summary cards, and **Glasshouse Paper** (light) + **Glasshouse Charcoal** (dark) themes

## Safety by design

- **Never sends externally on its own:** Every action (`Approve & track reply`, `Approve & archive`, `Edit`, `Dismiss`, `Archive email`, `Start task`) posts only a structured `[Decision Desk]` prompt to your configured orchestrator Paseo agent (`role=orchestrator` by default) via queued delivery.
- **Read-only local feeds:** Optional local JSON/Markdown feeds are only watched and read; archiving any Paseo agent always requires an explicit confirmation modal.
- **Sandboxed HTML previews:** Incoming HTML emails render inside Paseo's `HtmlFrame` with an empty network CSP (`csp: {}`), blocking remote scripts and tracking pixels.

## Install

Install directly from Git in Paseo:

```bash
paseo plugin add git:nerveband/decision-desk
```

Decision Desk works out of the box with your live Paseo agents and workspaces. No accounts, API keys, or external runtime dependencies are required.

## Optional local feed setup

To merge local read-only feeds (inbox messages, staged drafts, decisions, open loops, calendar holds, or daily briefs), configure paths in **Settings > Plugins > Decision Desk > Data feeds** or create `~/.config/decision-desk/config.json` on your Paseo daemon host:

```json
{
  "userName": "Maya",
  "orchestratorLabel": "role=orchestrator",
  "inboxFeedPath": "~/.orchestrator/inbox-feed.json",
  "decisionsJsonPath": "~/.orchestrator/decisions.json",
  "openLoopsPath": "~/notes/open-loops.md",
  "stateJsonPath": "~/.orchestrator/state.json",
  "routesYamlPath": "~/orchestrator/routes.yaml",
  "calendarProposalsPath": "~/.orchestrator/calendar-proposals.json",
  "briefsPath": "~/.orchestrator/briefs.json",
  "refreshCommand": "~/.local/bin/decision-desk-sync",
  "clientAliases": {
    "northwind": { "slug": "northwind", "name": "Northwind Studio", "monogram": "NW" },
    "harbor": { "slug": "harbor", "name": "Harbor Civic", "monogram": "HC" }
  },
  "hiddenClients": [],
  "privacyBlockPatterns": [],
  "hygieneChecks": {
    "blockEmDash": true,
    "blockEmoji": false,
    "lowercaseTerms": []
  },
  "pwa": {
    "enabled": false,
    "host": "127.0.0.1",
    "port": 6777,
    "authToken": "",
    "publicOrigin": "",
    "paseoUrl": ""
  }
}
```

## Development

```bash
npm install
npm run typecheck
npm test
```

## License

MIT
