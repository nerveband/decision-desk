#!/usr/bin/env node
// Stage a decision or outgoing draft in Decision Desk from any shell (fallback for threads without the
// stage_decision tool). Never sends anything.
//   node --no-warnings bin/desk-stage.ts stage --json '{"title":"...","draft":"...","channel":"gmail","recipient":"..."}'
//   node --no-warnings bin/desk-stage.ts resolve <id-or-key> [sent|done|dismissed]
//   node --no-warnings bin/desk-stage.ts list [--all]
// Add --operator to list or resolve any owner's items (otherwise only this thread's, or only shell-staged ones).
// PASEO_AGENT_ID links the item to the calling thread. The store path comes from DECISION_DESK_STAGED_PATH
// (Paseo threads get it from the plugin), DECISION_DESK_DECISIONS_PATH, or ~/.config/decision-desk/config.json.
// Needs Node 22.6+ (TypeScript type stripping); add --experimental-strip-types before Node 23.6.
import {
  listStagedDecisions,
  resolveStagedDecision,
  resolveStagedPathSync,
  stageDecision,
} from "../server/staged-store.ts";

const store = resolveStagedPathSync();
const agentId = process.env.PASEO_AGENT_ID || null;
const argv = process.argv.slice(2);
const operator = argv.includes("--operator");
const [cmd, ...rest] = argv.filter((a) => a !== "--operator");

function flag(name: string): string | undefined {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
}

async function main(): Promise<number> {
  if (cmd === "stage") {
    const raw = flag("--json") ?? (await new Response(process.stdin as unknown as ReadableStream).text());
    const rec = await stageDecision(store, JSON.parse(raw), { id: agentId, title: process.env.PASEO_AGENT_TITLE || null });
    console.log(rec.id);
    return 0;
  }
  if (cmd === "resolve" && rest[0]) {
    const outcome = rest[1] || "done";
    if (!["sent", "done", "dismissed"].includes(outcome)) {
      console.error("outcome must be sent, done, or dismissed");
      return 2;
    }
    const hit = await resolveStagedDecision(store, rest[0], outcome, operator ? { kind: "desk" } : { kind: "owner", agentId });
    if (!hit) {
      console.error(`No open staged item ${operator ? "has id" : agentId ? "from this thread matches" : "staged from a shell matches"} ${rest[0]}`);
      return 1;
    }
    console.log(`resolved ${hit.id}`);
    return 0;
  }
  if (cmd === "list") {
    const items = await listStagedDecisions(store, {
      includeResolved: rest.includes("--all"),
      ...(operator ? {} : { agentId, ownerOnly: true }),
    });
    for (const x of items) console.log(`${x.id}\t${x.status}\t${x.agentId?.slice(0, 8) ?? "-"}\t${x.title}`);
    return 0;
  }
  console.error("usage: desk-stage stage --json '{...}' | resolve <id> [sent|done|dismissed] | list [--all]  (add --operator for every owner)");
  return 2;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
