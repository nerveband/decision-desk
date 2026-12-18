# Code Review Guide (paseo-tasks-plugin / Decision Desk)

## What Counts as a Failure (Blockers)
- Allowing an approval button or RPC action to send an email, text, or external mutation without going through the orchestrator relay.
- Exposing raw tokens, credentials, or cross-client data leaks in feed payloads or logs.
- Breaking mobile tap targets (< 44 px), text legibility (< 16 px body), or causing horizontal overflow at 390 px.
- Dropping preview links, attachments, or thread linkages when a linked worker is archived.
- Introducing TypeScript errors or failing unit tests.

## Review Rules
- Cite exact `file:line` evidence for every finding.
- Skip lint/type issues already checked by `scripts/check.sh`.
- Cap Nits at 5 maximum.
