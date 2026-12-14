import type { RpcInput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { deskRelayDecisionRpc } from "../shared/contracts";
import type { DeskRuntimeConfig } from "./config";
import type { RawPaseoAgent } from "./aggregator";

export function formatRelayMessage(input: RpcInput<typeof deskRelayDecisionRpc>): string {
  if (input.customMessage && input.customMessage.trim()) {
    return input.customMessage.trim();
  }
  const verb = input.action.toUpperCase();
  const headerParts = [
    `[Decision Desk] ${verb}`,
    `Client: ${input.clientName}`,
    `Ref: ${input.itemId}`,
  ];
  if (input.channel) headerParts.push(`Channel: ${input.channel}`);
  if (input.account) headerParts.push(`Account: ${input.account}`);
  if (input.threadId) headerParts.push(`Thread: ${input.threadId}`);
  if (input.draftId) headerParts.push(`Draft: ${input.draftId}`);
  if (input.agentId) headerParts.push(`Agent: ${input.agentId}`);
  if (input.loopId && !input.itemId.includes(input.loopId)) headerParts.push(`Loop: ${input.loopId}`);
  if (input.trackedKey && !input.itemId.includes(input.trackedKey)) {
    headerParts.push(`Tracked: ${input.trackedKey}`);
  }
  if (input.disposition) headerParts.push(`Disposition: ${input.disposition}`);

  const lines = [headerParts.join(" | "), `Item: ${input.title}`];
  const extraRefs = (input.relatedIds ?? []).filter(
    (id) => id && id !== input.itemId && id !== input.threadId && id !== input.draftId,
  );
  if (extraRefs.length > 0) {
    lines.push(`Also close: ${extraRefs.join(", ")}`);
  }

  if (input.action === "approve_close") {
    lines.push(
      input.note?.trim()
        ? `Instruction: Approve, send draft, close thread, and archive worker. Note: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Send draft through the standard approval flow, close thread, and archive worker.",
    );
  } else if (input.action === "approve_wait") {
    lines.push(
      input.note?.trim()
        ? `Instruction: Approve, send draft, and mark waiting on reply. Note: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Send draft through the standard approval flow and mark waiting on reply.",
    );
  } else if (input.action === "approve") {
    lines.push(
      input.note?.trim()
        ? `Instruction: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Proceed through the standard approval flow.",
    );
  } else if (input.action === "edit") {
    lines.push(`Requested edit:\n${(input.editedDraft ?? input.note ?? "").trim()}`);
  } else if (input.action === "start_task") {
    if (input.modelHint?.trim()) {
      lines.push(`Routing hint: ${input.modelHint.trim()}`);
    }
    lines.push(
      `Task kickoff:\n${(input.note ?? input.editedDraft ?? `Start a top-level work thread for: ${input.title}`).trim()}`,
    );
  } else if (input.action === "draft_reply") {
    lines.push(
      `Draft reply request:\n${(input.note ?? input.editedDraft ?? "Complete doable reversible prep first and stage a word-for-word outgoing draft for approval.").trim()}`,
    );
  } else if (input.action === "archive_email") {
    const disp = input.disposition ?? "done";
    if (disp === "waiting") {
      lines.push(
        `Instruction: Archive associated Gmail thread out of inbox and mark waiting on reply (client state).${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      );
    } else if (disp === "dismiss") {
      lines.push(
        `Instruction: Archive associated Gmail thread, close without action, and record as not needed.${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      );
    } else {
      lines.push(
        `Instruction: Archive associated Gmail thread (unstar, remove INBOX and agent labels), mark done, and archive linked worker if present.${input.note?.trim() ? ` Note: ${input.note.trim()}` : ""}`,
      );
    }
  } else {
    lines.push(`Dismiss reason: ${(input.reason ?? input.note ?? "Dismissed").trim()}`);
  }
  return lines.join("\n");
}

export function findOrchestratorAgent(
  agents: readonly RawPaseoAgent[],
  config: Pick<DeskRuntimeConfig, "orchestratorLabelKey" | "orchestratorLabelValue">,
): RawPaseoAgent | null {
  const matches = agents.filter(
    (a) =>
      !a.archivedAt &&
      a.labels[config.orchestratorLabelKey]?.toLowerCase() ===
        config.orchestratorLabelValue.toLowerCase(),
  );
  if (matches.length === 0) return null;
  return (
    matches.find((a) => a.status === "idle" || a.status === "running" || a.status === "initializing") ??
    matches.find((a) => a.status !== "closed") ??
    matches[0]
  );
}

/**
 * Relays all actions strictly to the configured orchestrator agent via Paseo SDK.
 * Never sends external email, WhatsApp, or calendar writes directly.
 */
export async function relayDecisionToOrchestrator(
  input: RpcInput<typeof deskRelayDecisionRpc>,
  agents: readonly RawPaseoAgent[],
  config: DeskRuntimeConfig,
  paseo: PluginHandlerContext["paseo"],
) {
  const target = findOrchestratorAgent(agents, config);
  const messageSent = formatRelayMessage(input);
  const relayedAt = new Date().toISOString();

  if (!target) {
    return {
      ok: false,
      orchestratorId: null,
      orchestratorName: null,
      relayedAt,
      messageSent,
      error: `No active Paseo agent found with label ${config.orchestratorLabelKey}=${config.orchestratorLabelValue}.`,
    };
  }

  const handle = paseo.agents.ref(target.id);
  try {
    await handle.send(messageSent, {
      activeTurnBehavior: "queue",
    } as Parameters<typeof handle.send>[1]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/queue|activeTurnBehavior|unsupported/i.test(msg)) {
      await handle.send(messageSent);
    } else {
      return {
        ok: false,
        orchestratorId: target.id,
        orchestratorName: target.title,
        relayedAt,
        messageSent,
        error: msg,
      };
    }
  }

  return {
    ok: true,
    orchestratorId: target.id,
    orchestratorName: target.title,
    relayedAt,
    messageSent,
  };
}
