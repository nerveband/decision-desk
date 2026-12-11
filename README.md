# Decision Desk for Paseo

A mobile-first, cross-platform Paseo plugin (`id: decision-desk`) that turns Paseo into a calm personal decision desk across desktop, web, iOS, and Android.

## Features

- **Needs you decisions**: 1-line refresher, clear decision question, and word-for-word outgoing draft with thumb-reach **Approve / Edit / Dismiss** actions.
- **Orchestrator-only relay**: Approve, Edit, and Dismiss only send a structured `[Decision Desk]` message to your active orchestrator Paseo agent (`role=orchestrator` by default). The plugin never sends email, chat messages, or calendar invites directly.
- **Full operational views**: Working threads, Waiting on others with follow-up due dates and overdue indicators, Open loops, Morning and Afternoon briefs, and Calendar holds and proposals.
- **Client Spaces**: Per-client hubs with Overview, Threads, Open Loops, and Calendar tabs, plus one-click Open thread, read-only embedded `AgentChat` peek, Wake, and explicit-confirm Archive.
- **Mobile-first & offline-tolerant**: Built purely on Paseo's cross-platform React Native primitives and host UI kit (`>= 44 px` tap targets, `>= 16 px` body copy, zero hover-only controls, cached snapshot fallback on reconnect).
- **Optional themes**: Ships `Glasshouse Paper` (light) and `Glasshouse Charcoal` (dark) under Settings > Appearance.

## Runtime configuration (local only)

Decision Desk works immediately with live Paseo agents and workspaces. To connect optional read-only local feeds, either configure paths under **Settings > Plugins > Decision Desk > Data feeds** or create `~/.config/decision-desk/config.json`:

```json
{
  "userName": "Maya",
  "orchestratorLabel": "role=orchestrator",
  "openLoopsPath": "~/notes/open-loops.md",
  "stateJsonPath": "~/.orchestrator/state.json",
  "routesYamlPath": "~/orchestrator/routes.yaml",
  "decisionsJsonPath": "~/.config/decision-desk/decisions.json",
  "proactiveQueuePath": "~/.orchestrator/proactive-radar-queue.json",
  "calendarProposalsPath": "~/.orchestrator/calendar-proposals.json",
  "campaignRadarPath": "~/.orchestrator/campaign-radar-queue.json",
  "briefsPath": "~/.config/decision-desk/briefs",
  "collectorHealthPath": "~/.orchestrator/collector-health.json",
  "clientAliases": {
    "northwind": { "slug": "northwind", "name": "Northwind Studio", "monogram": "NW" }
  },
  "hiddenClients": [],
  "privacyBlockPatterns": []
}
```

### Optional `decisions.json` schema

```json
{
  "decisions": [
    {
      "id": "dec-1",
      "client": "northwind",
      "title": "Confirm Friday showcase launch",
      "refresher": "Priya asked whether the showcase page can launch Friday.",
      "question": "Send the Friday launch confirmation draft?",
      "draft": "Hi Priya, Friday at 10 AM works well on our side.",
      "channel": "Email",
      "recipient": "Priya",
      "dueDate": "2026-12-12",
      "urgency": "high"
    }
  ]
}
```

## Development

```bash
npm install
npm run typecheck
npm test
```

Static mobile-first mockups using invented sample fixtures live in `mocks/`.
