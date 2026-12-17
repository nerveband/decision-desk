import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  listStagedDecisions,
  resolveStagedDecision,
  stageDecision,
  stagedDecisionsPath,
} from "./staged-store";

type ResolveStorePath = () => Promise<string>;

// The daemon may run a bundled copy, so look for the CLI next to the source and in the working dir.
function findCli(): string {
  const candidates: string[] = [];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.join(here, "..", "bin", "desk-stage.ts"), path.join(here, "bin", "desk-stage.ts"));
  } catch {}
  candidates.push(path.join(process.cwd(), "bin", "desk-stage.ts"));
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}
const CLI_PATH = findCli();

export function deskStagingInstructions(hasTools: boolean): string {
  const how = hasTools
    ? "call the `stage_decision` tool"
    : `run \`node --no-warnings ${CLI_PATH} stage --json '{\"title\":...,\"draft\":...}'\` (same fields as below; PASEO_AGENT_ID links it to this thread)`;
  return [
    "Decision Desk: whenever you need the user's decision or have an outgoing message ready for approval",
    "(email, WhatsApp, Slack, iMessage, a post, or any yes/no call), " + how + " so it shows in the Decision Desk.",
    "Do this even when the draft only exists in this chat or a file and not in any mailbox.",
    "Fields: title, the exact word-for-word draft, channel, recipient, subject, account, threadId, client, one clear question, context, links.",
    "If the draft is also saved in a mailbox, include its account and threadId so it is not shown twice.",
    "Stage one item per draft or decision. Re-stage with the same key to update it.",
    hasTools
      ? "Call `resolve_decision` once it is sent, done, or no longer needed."
      : `Run \`node --no-warnings ${CLI_PATH} resolve <id> sent\` once it is sent, done, or no longer needed.`,
    "Staging never sends anything; still wait for approval before sending.",
  ].join(" ");
}

export function createStagingTools(resolveStorePath: ResolveStorePath) {
  const stage = defineAgentTool({
    name: "stage_decision",
    title: "Stage a decision in Decision Desk",
    description:
      "Put a decision or a word-for-word outgoing draft (any channel, any client) in the user's Decision Desk for approval. Never sends anything.",
    input: z.object({
      title: z.string().min(1).describe("Short plain-English title, e.g. 'Reply to Omar about corporate ads'"),
      draft: z.string().optional().describe("Exact outgoing text, word for word. Omit for a pure yes/no decision."),
      question: z.string().optional().describe("One clear question for the user"),
      channel: z
        .string()
        .optional()
        .describe("gmail, whatsapp, slack, imessage, social, website, or other"),
      recipient: z.string().optional().describe("Who it goes to (name and/or address)"),
      subject: z.string().optional(),
      account: z.string().optional().describe("Sending account, e.g. the Gmail address it would go out from"),
      threadId: z.string().optional().describe("Gmail thread id or chat id it replies to, if any"),
      client: z.string().optional().describe("Client slug, e.g. isla"),
      context: z.string().optional().describe("One-sentence refresher: who, what project, what just happened"),
      links: z.array(z.string()).optional().describe("Preview or reference URLs"),
      urgency: z.enum(["high", "normal", "low"]).optional(),
      key: z.string().optional().describe("Stable key; re-staging the same key updates the item. Defaults to title."),
    }),
    async execute(input, { agent }) {
      const rec = await stageDecision(await resolveStorePath(), input, { id: agent.id, title: agent.title });
      return { text: `Staged in Decision Desk as ${rec.id}.`, structuredContent: { id: rec.id } };
    },
  });

  const resolve = defineAgentTool({
    name: "resolve_decision",
    title: "Resolve a staged Decision Desk item",
    description: "Remove an item this thread staged from the Decision Desk once it is sent, done, or no longer needed.",
    input: z.object({
      id: z.string().min(1).describe("The id stage_decision returned, or the key/title used"),
      outcome: z.enum(["sent", "done", "dismissed"]).default("done"),
    }),
    async execute(input, { agent }) {
      const hit = await resolveStagedDecision(await resolveStorePath(), input.id, input.outcome, agent.id);
      return hit
        ? { text: `Resolved ${hit.id} (${input.outcome}).` }
        : { text: `No staged item matches ${input.id}.`, isError: true };
    },
  });

  const list = defineAgentTool({
    name: "list_staged_decisions",
    title: "List this thread's Decision Desk items",
    description: "List the open Decision Desk items this thread has staged.",
    input: z.object({}),
    async execute(_input, { agent }) {
      const items = await listStagedDecisions(await resolveStorePath(), { agentId: agent.id });
      return {
        text: items.length ? items.map((x) => `${x.id}: ${x.title}`).join("\n") : "No open staged items.",
        structuredContent: { items: items.map((x) => ({ id: x.id, key: x.key, title: x.title })) },
      };
    },
  });

  return [stage, resolve, list];
}

export function registerStagingHook(server: PluginServerContext, resolveStorePath: ResolveStorePath) {
  const tools = createStagingTools(resolveStorePath);
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.background) return undefined;
    // Older daemons have no capabilities field and accept both.
    const caps = (request as { capabilities?: { tools?: boolean; appendSystemPrompt?: boolean } }).capabilities;
    const canTools = caps?.tools !== false;
    const canPrompt = caps?.appendSystemPrompt !== false;
    return {
      ...request,
      ...(canTools ? { tools: [...request.tools, ...tools] } : {}),
      ...(canPrompt
        ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), deskStagingInstructions(canTools)] }
        : {}),
    };
  });
}

export { stagedDecisionsPath };
