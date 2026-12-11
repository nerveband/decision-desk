# Decision Desk for Paseo

A mobile-first personal decision desk plugin for Paseo.

## What it does

- Brings Needs you decisions (1-line refresher, decision question, and word-for-word outgoing drafts), Working threads, Waiting on others with follow-up due dates, Open loops, Morning and Afternoon briefs, and Calendar holds and proposals into one native Paseo surface.
- Groups items by client and provides dedicated Client Space screens alongside a live sidebar badge, optional custom sidebar view, workspace row badges, Command Center entries, and the `/desk` slash command.
- Routes Approve, Edit, and Dismiss actions exclusively to your configured orchestrator Paseo agent (`role=orchestrator` by default) so your orchestrator runs its normal approval flow.

## Setup and configuration

Works out of the box with live Paseo agents and workspaces. To connect optional local read-only feeds, open Settings > Plugins > Decision Desk > Data feeds or place a local JSON file at `~/.config/decision-desk/config.json`.

## Data and safety boundaries

- Reads local files strictly read-only from paths configured on your host.
- Never sends email, chat messages, or calendar invitations directly.
- Archiving a Paseo thread requires an explicit confirmation modal.
- Requires Paseo 0.20.0 or later.
