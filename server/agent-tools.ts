import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { listStagedDecisions, resolveStagedDecision, stageDecision } from "./staged-store";

type ResolveStorePath = () => Promise<string>;

const PLUGIN_ID = "decision-desk";
const CLI_REL = path.join("bin", "desk-stage.ts");

/**
 * The daemon runs plugins from a bundle (no import.meta.url, no __dirname, cwd "/"), so find the plugin
 * folder the way Paseo records it: a path install in <PASEO_HOME>/config.json, or a managed install under
 * <PASEO_HOME>/plugins. Returns null when the CLI cannot be found.
 */
export function findCliPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const home = env.PASEO_HOME || path.join(os.homedir(), ".paseo");
  const roots: string[] = [];
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
    for (const [id, entry] of Object.entries((cfg?.plugins ?? {}) as Record<string, { path?: unknown }>)) {
      if (typeof entry?.path === "string" && (id === PLUGIN_ID || fs.existsSync(path.join(entry.path, CLI_REL)))) {
        roots.push(entry.path);
      }
    }
  } catch {}
  try {
    const managed = path.join(home, "plugins");
    for (const name of fs.readdirSync(managed)) roots.push(path.join(managed, name));
  } catch {}
  for (const root of roots) {
    const cli = path.join(root, CLI_REL);
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, "paseo-plugin.json"), "utf8"));
      if (manifest?.id === PLUGIN_ID && fs.existsSync(cli)) return cli;
    } catch {}
  }
  return null;
}

/** The daemon's own node runs the TypeScript CLI; older 22.x needs the strip-types flag. */
export function cliCommand(cliPath: string): string {
  const [major, minor] = process.versions.node.split(".").map(Number);
  const strip = major < 23 || (major === 23 && minor < 6) ? " --experimental-strip-types" : "";
  return `"${process.execPath}" --no-warnings${strip} "${cliPath}"`;
}

export function deskStagingInstructions(hasTools: boolean, cli: string | null): string | null {
  if (!hasTools && !cli) return null;
  const how = hasTools
    ? "call the `stage_decision` tool"
    : `run \`${cli} stage --json '{"title":...,"draft":...}'\` (same fields as below)`;
  return [
    "Decision Desk: whenever you need the user's decision or have an outgoing message ready for approval",
    `(email, WhatsApp, Slack, iMessage, a post, or any yes/no call), ${how} so it shows in the Decision Desk.`,
    "Do this even when the draft only exists in this chat or a file and not in any mailbox.",
    "Fields: title, the exact word-for-word draft, channel, recipient, subject, account, threadId, client, one clear question, context, links.",
    "If the draft is also saved in a mailbox, include its account and threadId so it is not shown twice.",
    "Stage one item per draft or decision. Re-stage with the same key to update it.",
    hasTools
      ? "Call `resolve_decision` once it is sent, done, or no longer needed."
      : `Run \`${cli} resolve <id> sent\` once it is sent, done, or no longer needed.`,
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
      channel: z.string().optional().describe("gmail, whatsapp, slack, imessage, social, website, or other"),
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
      try {
        const rec = await stageDecision(await resolveStorePath(), input, { id: agent.id, title: agent.title });
        const note = rec.status === "resolved" ? " The user already cleared this exact item, so it stays hidden." : "";
        return { text: `Staged in Decision Desk as ${rec.id}.${note}`, structuredContent: { id: rec.id, status: rec.status } };
      } catch (err) {
        return { text: err instanceof Error ? err.message : String(err), isError: true };
      }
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
        : { text: `No open item from this thread matches ${input.id}.`, isError: true };
    },
  });

  const list = defineAgentTool({
    name: "list_staged_decisions",
    title: "List this thread's Decision Desk items",
    description:
      "List the Decision Desk items this thread staged, including ones the user approved or dismissed in the desk.",
    input: z.object({}),
    async execute(_input, { agent }) {
      const items = await listStagedDecisions(await resolveStorePath(), { agentId: agent.id, includeResolved: true });
      const label = (x: (typeof items)[number]) =>
        x.status === "open" ? "open" : `${x.outcome ?? "resolved"}${x.resolvedBy === "desk" ? " by user in desk" : ""}`;
      return {
        text: items.length ? items.map((x) => `${x.id} [${label(x)}]: ${x.title}`).join("\n") : "No staged items.",
        structuredContent: {
          items: items.map((x) => ({ id: x.id, key: x.key, title: x.title, status: x.status, outcome: x.outcome ?? null })),
        },
      };
    },
  });

  return [stage, resolve, list];
}

export function registerStagingHook(server: PluginServerContext, resolveStorePath: ResolveStorePath) {
  const tools = createStagingTools(resolveStorePath);
  let cli: string | null | undefined;
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.background) return undefined;
    // Older daemons have no capabilities field and accept both.
    const caps = (request as { capabilities?: { tools?: boolean; appendSystemPrompt?: boolean } }).capabilities;
    const canTools = caps?.tools !== false;
    const canPrompt = caps?.appendSystemPrompt !== false;
    if (cli === undefined) cli = findCliPath();
    const storePath = await resolveStorePath();
    const note = canPrompt ? deskStagingInstructions(canTools, cli ? cliCommand(cli) : null) : null;
    return {
      ...request,
      // The CLI fallback then writes exactly where the desk reads, whatever the host settings say.
      env: { ...request.env, DECISION_DESK_STAGED_PATH: storePath },
      ...(canTools ? { tools: [...request.tools, ...tools] } : {}),
      ...(note ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), note] } : {}),
    };
  });
}
