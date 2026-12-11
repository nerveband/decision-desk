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
  const lines = [
    `[Decision Desk] ${verb} | Client: ${input.clientName} | Ref: ${input.itemId}`,
    `Item: ${input.title}`,
  ];
  if (input.action === "approve") {
    lines.push(
      input.note?.trim()
        ? `Instruction: ${input.note.trim()}`
        : "Instruction: Approved via Decision Desk. Proceed through the standard approval flow.",
    );
  } else if (input.action === "edit") {
    lines.push(`Requested edit:\n${(input.editedDraft ?? input.note ?? "").trim()}`);
  } else {
    lines.push(`Dismiss reason: ${(input.reason ?? input.note ?? "Dismissed").trim()}`);
  }
  return lines.join("\n");
}

export function findOrchestratorAgent(
  agents: readonly RawPaseoAgent[],
  config: Pick<DeskRuntimeConfig, "orchestratorLabelKey" | "orchestratorLabelValue">,
): RawPaseoAgent | null {
  return (
    agents.find(
      (a) =>
        !a.archivedAt &&
        a.labels[config.orchestratorLabelKey]?.toLowerCase() ===
          config.orchestratorLabelValue.toLowerCase(),
    ) ?? null
  );
}

/**
 * Relays Approve / Edit / Dismiss strictly to the configured orchestrator agent via Paseo SDK.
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
