# Decision Desk for Paseo

A mobile-first, cross-platform Paseo plugin (`id: decision-desk`) that turns Paseo into a calm personal decision desk and unified inbox across iOS, Android, web, and desktop.

## Features

- **Needs you decisions**: 1-line refresher, clear decision question, word-for-word outgoing draft (plain text or sandboxed `HtmlFrame`), draft hygiene checks, clickable preview links, and thumb-reach **Approve / Edit / Dismiss** actions (`Send & archive` vs `Send & wait on reply`).
- **Unified Inbox inside Paseo**: Read sanitized HTML emails (tracking beacons stripped, empty CSP `HtmlFrame`) alongside WhatsApp, Slack, and iMessage feeds, review staged drafts, and launch new top-level tasks directly from any message without opening another inbox.
- **Embedded live conversations (`AgentChat`)**: Toggle live interactive or read-only embedded conversation views right inside any item card, plus a one-tap embedded orchestrator chat drawer.
- **Full Paseo architecture integration**:
  - Cross-platform screens (`home`, `client`) with mobile sticky thumb bar (`>= 44 px` tap targets, `>= 16 px` body text, zero overflow at 390 px)
  - Workspace panel (`Decision Desk`) and Agent panel (`Inbox & Draft`)
  - Scrolling chat footer card (`addChatFooterItem`) and composer pill (`addComposerPillItem`)
  - Native composer attachment source (`Inbox & Decisions`) to attach live emails, drafts, decisions, and open loops directly into any prompt
  - Sidebar header rows, optional client-grouped sidebar view, workspace row badges, Command Center items, rebindable shortcuts (`Mod+Shift+D`, `Mod+Shift+I`, `J`/`K`/`N`), `/desk` slash command, timeline card renderer, and `Glasshouse Paper` / `Glasshouse Charcoal` themes
- **Strict orchestrator-only relay**: Every action posts ONLY a structured `[Decision Desk]` message to your configured orchestrator Paseo agent (`role=orchestrator` by default) via queued send. Never sends email, chat messages, or calendar invites directly.

## Runtime configuration (local only)

Decision Desk works immediately with live Paseo agents and workspaces. To connect optional read-only local feeds, either configure paths under **Settings > Plugins > Decision Desk > Data feeds** or create `~/.config/decision-desk/config.json`:

```json
{
  "userName": "Maya",
  "orchestratorLabel": "role=orchestrator",
  "inboxFeedPath": "~/.orchestrator/inbox-feed.json",
  "gmailTriageLogPath": "~/.orchestrator/gmail-triage-log.json",
  "decisionsJsonPath": "~/.orchestrator/decisions.json",
  "openLoopsPath": "~/notes/open-loops.md",
  "stateJsonPath": "~/.orchestrator/state.json",
  "routesYamlPath": "~/orchestrator/routes.yaml",
  "proactiveQueuePath": "~/.orchestrator/proactive-radar-queue.json",
  "calendarProposalsPath": "~/.orchestrator/calendar-proposals.json",
  "campaignRadarPath": "~/.orchestrator/campaign-radar-queue.json",
  "briefsPath": "~/.orchestrator/briefs.json",
  "collectorHealthPath": "~/.orchestrator/collector-health.json",
  "refreshCommand": "~/.local/bin/decision-desk-sync",
  "clientAliases": {
    "northwind": { "slug": "northwind", "name": "Northwind Studio", "monogram": "NW" }
  },
  "hiddenClients": [],
  "privacyBlockPatterns": [],
  "hygieneChecks": {
    "blockEmDash": true,
    "blockEmoji": false,
    "lowercaseTerms": []
  }
}
```

## Install from Git

```bash
paseo plugin add git:nerveband/decision-desk
```

## Development

```bash
npm install
npm run typecheck
npm test
```

Static mobile-first mockups using invented sample fixtures live in `mocks/`.
